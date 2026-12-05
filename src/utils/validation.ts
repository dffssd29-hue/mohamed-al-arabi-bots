export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const clean = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) && clean.length <= 254;
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, error: 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'كلمة المرور طويلة جداً' };
  }
  if (!/[A-Za-z\u0600-\u06FF]/.test(password) || !/\d/.test(password)) {
    return { valid: false, error: 'يجب أن تحتوي كلمة المرور على أحرف وأرقام على الأقل' };
  }
  return { valid: true };
}

export function sanitizeInternationalPhone(input: string): { valid: boolean; digits: string; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, digits: '', error: 'يرجى إدخال رقم الهاتف بصيغة دولية' };
  }
  const cleaned = trimmed.replace(/[\s\-().+]/g, '');
  if (!/^\d{8,15}$/.test(cleaned) || cleaned.startsWith('0')) {
    return {
      valid: false,
      digits: '',
      error: 'أدخل رقماً دولياً صحيحاً بدون أصفار بادئة (مثال: 201034558764 أو +201034558764)',
    };
  }
  return { valid: true, digits: cleaned };
}

export function sanitizeRelativeWorkspacePath(relPath: string): { valid: boolean; normalized: string; error?: string } {
  const raw = relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw || raw === '.' || raw === '..') {
    return { valid: false, normalized: '', error: 'اسم المسار غير صالح' };
  }
  const parts = raw.split('/').filter(Boolean);
  if (parts.length === 0) {
    return { valid: false, normalized: '', error: 'المسار فارغ' };
  }
  for (const part of parts) {
    if (part === '.' || part === '..' || /[\0<>:"|?*]/.test(part)) {
      return { valid: false, normalized: '', error: 'المسار يحتوي على أحرف أو مقاطع غير مسموح بها' };
    }
  }
  return { valid: true, normalized: parts.join('/') };
}

export interface ParsedTermuxCommand {
  allowed: boolean;
  binary: string;
  args: string[];
  reason?: string;
  redirectMode?: 'overwrite' | 'append';
  redirectTarget?: string;
  writeContent?: string;
  needsHeredocBody?: boolean;
}

const ALLOWED_TERMUX_BINARIES = new Set([
  'ls',
  'cd',
  'pwd',
  'cat',
  'head',
  'tail',
  'wc',
  'mkdir',
  'touch',
  'rm',
  'mv',
  'cp',
  'echo',
  'node',
  'python',
  'python3',
  'help',
  'clear',
]);

function splitShellStatements(input: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
      continue;
    }
    if (ch === '&' && input[i + 1] === '&') {
      if (current.trim()) statements.push(current.trim());
      current = '';
      i++;
      continue;
    }
    current += ch;
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function isForbiddenOutsideWorkspacePath(arg: string, allowRelativeDotDotForCd: boolean): boolean {
  if (arg.startsWith('/')) return true;
  if (arg.includes('..')) {
    if (!allowRelativeDotDotForCd) return true;
    // Only allow clean ".." or "../sub" segments for cd; sandbox still enforces workspace root boundary
    return arg.includes('\0') || /[<>:"|?*]/.test(arg);
  }
  return false;
}

export function parseSafeTermuxCommand(commandLine: string): ParsedTermuxCommand {
  const trimmed = commandLine.trim();
  if (!trimmed) {
    return { allowed: false, binary: '', args: [], reason: 'يرجى كتابة أمر للتنفيذ' };
  }

  // Multi-line heredoc or `cat > file\n...` support
  const lines = commandLine.replace(/\r\n/g, '\n').split('\n');
  const firstLine = lines[0].trim();

  const heredocMatch =
    firstLine.match(/^cat\s+<<\s*['"]?([A-Za-z0-9_]+)['"]?\s*(>>?)\s*(\S+)$/i) ||
    firstLine.match(/^cat\s+(>>?)\s*(\S+)\s+<<\s*['"]?([A-Za-z0-9_]+)['"]?$/i);

  if (heredocMatch) {
    const isFirstPattern = /^cat\s+<</i.test(firstLine);
    const delimiter = isFirstPattern ? heredocMatch[1] : heredocMatch[3];
    const op = isFirstPattern ? heredocMatch[2] : heredocMatch[1];
    const target = (isFirstPattern ? heredocMatch[3] : heredocMatch[2]).replace(/^["']|["']$/g, '');
    if (isForbiddenOutsideWorkspacePath(target, false)) {
      return {
        allowed: false,
        binary: 'cat',
        args: [target],
        reason: 'المسارات المطلقة أو الخروج عن مجلد المشروع غير مسموح به',
      };
    }
    const bodyLines = lines.slice(1);
    const endIdx = bodyLines.findIndex((l) => l.trim() === delimiter);
    const contentLines = endIdx >= 0 ? bodyLines.slice(0, endIdx) : bodyLines;
    return {
      allowed: true,
      binary: 'cat',
      args: [target],
      redirectMode: op === '>>' ? 'append' : 'overwrite',
      redirectTarget: target,
      writeContent: contentLines.join('\n') + (contentLines.length > 0 ? '\n' : ''),
      needsHeredocBody: lines.length === 1,
    };
  }

  // Block dangerous shell operators: pipes, subshells, backticks, single background &, escapes
  if (/[|`$\\]/.test(firstLine) || /(^|[^&])&([^&]|$)/.test(firstLine) || /\|\|/.test(firstLine)) {
    return {
      allowed: false,
      binary: '',
      args: [],
      reason: 'عوامل الربط المتقدمة أو الحقن غير مسموح بها في البيئة المعزولة',
    };
  }

  // Check single-line `cat > file` or `cat >> file` (possibly followed by pasted lines)
  const catRedirect = firstLine.match(/^cat\s*(>>?)\s*(\S+)$/i);
  if (catRedirect) {
    const op = catRedirect[1];
    const target = catRedirect[2].replace(/^["']|["']$/g, '');
    if (isForbiddenOutsideWorkspacePath(target, false)) {
      return {
        allowed: false,
        binary: 'cat',
        args: [target],
        reason: 'المسارات المطلقة أو الخروج عن مجلد المشروع غير مسموح به',
      };
    }
    const hasExtraLines = lines.length > 1;
    const bodyLines = lines.slice(1);
    const eofIdx = bodyLines.findIndex((l) => l.trim() === 'EOF');
    const contentLines = eofIdx >= 0 ? bodyLines.slice(0, eofIdx) : bodyLines;
    return {
      allowed: true,
      binary: 'cat',
      args: [target],
      redirectMode: op === '>>' ? 'append' : 'overwrite',
      redirectTarget: target,
      writeContent: hasExtraLines ? contentLines.join('\n') + '\n' : '',
      needsHeredocBody: !hasExtraLines,
    };
  }

  // Check `echo "..." > file` or `echo text >> file`
  const echoRedirect = firstLine.match(/^echo\s+(.+?)\s*(>>?)\s*(\S+)$/i);
  if (echoRedirect) {
    const rawText = echoRedirect[1].trim().replace(/^["']|["']$/g, '');
    const op = echoRedirect[2];
    const target = echoRedirect[3].replace(/^["']|["']$/g, '');
    if (isForbiddenOutsideWorkspacePath(target, false)) {
      return {
        allowed: false,
        binary: 'echo',
        args: [rawText],
        reason: 'المسارات المطلقة أو الخروج عن مجلد المشروع غير مسموح به',
      };
    }
    return {
      allowed: true,
      binary: 'echo',
      args: [rawText],
      redirectMode: op === '>>' ? 'append' : 'overwrite',
      redirectTarget: target,
      writeContent: `${rawText}\n`,
    };
  }

  // Reject any unsupported redirection syntax
  if (/[><]/.test(firstLine)) {
    return {
      allowed: false,
      binary: '',
      args: [],
      reason: 'صيغة إعادة التوجيه المدعومة هي: cat > filename أو echo "text" > filename',
    };
  }

  const tokens = firstLine.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  const firstToken = tokens[0];
  if (!firstToken) {
    return { allowed: false, binary: '', args: [], reason: 'أمر غير صالح' };
  }
  const binary = firstToken.toLowerCase();
  const args = tokens.slice(1).map((t) => t.replace(/^["']|["']$/g, ''));

  if (!ALLOWED_TERMUX_BINARIES.has(binary)) {
    return {
      allowed: false,
      binary,
      args,
      reason: `الأمر "${binary}" غير مدرج في قائمة الأوامر المسموح بها في البيئة المعزولة`,
    };
  }

  if (binary === 'node') {
    const versionOnly = args.length === 1 && (args[0] === '-v' || args[0] === '--version');
    if (!versionOnly && args.some((a) => a === '-e' || a === '--eval' || a === '-p' || a === '--print' || a.startsWith('-'))) {
      return {
        allowed: false,
        binary,
        args,
        reason: 'تشغيل الأوامر المضمنة عبر -e غير مسموح؛ شغّل ملفاً داخل مساحة العمل مثل: node index.js',
      };
    }
  }

  if (binary === 'python' || binary === 'python3') {
    const versionOnly = args.length === 1 && (args[0] === '-v' || args[0] === '-V' || args[0] === '--version');
    if (!versionOnly && args.some((a) => a === '-c' || a === '-m' || a.startsWith('-'))) {
      return {
        allowed: false,
        binary,
        args,
        reason: 'تشغيل الأوامر المضمنة في بايثون غير مسموح؛ شغّل ملفاً داخل مساحة العمل مثل: python3 main.py',
      };
    }
  }

  const allowDotDot = binary === 'cd';
  for (const arg of args) {
    if (isForbiddenOutsideWorkspacePath(arg, allowDotDot)) {
      return {
        allowed: false,
        binary,
        args,
        reason: 'المسارات المطلقة أو الخروج عن مجلد المشروع غير مسموح به',
      };
    }
  }

  return { allowed: true, binary, args };
}

export function parseTermuxScript(commandLine: string): {
  allowed: boolean;
  commands: ParsedTermuxCommand[];
  reason?: string;
} {
  const trimmed = commandLine.trim();
  if (!trimmed) {
    return { allowed: false, commands: [], reason: 'يرجى كتابة أمر للتنفيذ' };
  }

  // If it starts with heredoc / multi-line cat redirection, parse as a single command block
  if (/^cat\s*(?:<<|>>?)/i.test(trimmed)) {
    const parsed = parseSafeTermuxCommand(commandLine);
    if (!parsed.allowed) {
      return { allowed: false, commands: [], reason: parsed.reason };
    }
    return { allowed: true, commands: [parsed] };
  }

  const rawLines = commandLine
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const commands: ParsedTermuxCommand[] = [];
  for (const line of rawLines) {
    const parts = splitShellStatements(line);
    for (const part of parts) {
      const parsed = parseSafeTermuxCommand(part);
      if (!parsed.allowed) {
        return { allowed: false, commands: [], reason: parsed.reason };
      }
      commands.push(parsed);
    }
  }

  return { allowed: commands.length > 0, commands };
}

export function formatPriceLabel(isPaid: boolean, price: number, currency = 'EGP'): string {
  if (!isPaid || price <= 0) {
    return 'مجاني';
  }
  const formatted = new Intl.NumberFormat('ar-EG', {
    maximumFractionDigits: 2,
  }).format(price);
  const unit = currency === 'EGP' ? 'ج.م' : currency === 'USD' ? 'دولار' : currency;
  return `${formatted} ${unit}`;
}

export const OTP_EXPIRY_MINUTES = 10;
export const OTP_EXPIRY_MS = OTP_EXPIRY_MINUTES * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export interface OtpRecordCheckInput {
  used_at?: string | null;
  expires_at: string;
  attempts: number;
}

export interface OtpRecordCheckResult {
  valid: boolean;
  reason?: 'missing' | 'used' | 'expired' | 'attempts_exceeded';
  error?: string;
}

export function computeOtpExpiryDate(nowMs = Date.now()): string {
  return new Date(nowMs + OTP_EXPIRY_MS).toISOString();
}

export function evaluateOtpRecordState(
  record: OtpRecordCheckInput | null | undefined,
  nowMs = Date.now()
): OtpRecordCheckResult {
  if (!record) {
    return {
      valid: false,
      reason: 'missing',
      error: 'لا يوجد رمز تحقق نشط؛ اطلب إعادة إرسال الرمز',
    };
  }
  if (record.used_at) {
    return {
      valid: false,
      reason: 'used',
      error: 'تم استخدام هذا الرمز مسبقاً ولا يمكن إعادة استخدامه؛ اطلب رمزاً جديداً',
    };
  }
  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    return {
      valid: false,
      reason: 'attempts_exceeded',
      error: 'تم استنفاد محاولات التحقق لهذا الرمز. اطلب رمزاً جديداً',
    };
  }
  if (new Date(record.expires_at).getTime() <= nowMs) {
    return {
      valid: false,
      reason: 'expired',
      error: `انتهت صلاحية الرمز (${OTP_EXPIRY_MINUTES} دقائق). اطلب إعادة إرسال رمز جديد`,
    };
  }
  return { valid: true };
}

export interface BotCommandRule {
  trigger: string;
  response: string;
  enabled: boolean;
}

export function sanitizeBotCommands(input: unknown): BotCommandRule[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const clean: BotCommandRule[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const rawTrigger = String((item as Record<string, unknown>).trigger ?? '').trim();
    const rawResponse = String((item as Record<string, unknown>).response ?? '').trim();
    const enabled = Boolean((item as Record<string, unknown>).enabled ?? true);
    if (!rawTrigger || !rawResponse) continue;
    const key = rawTrigger.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({
      trigger: rawTrigger.slice(0, 64),
      response: rawResponse.slice(0, 2000),
      enabled,
    });
    if (clean.length >= 50) break;
  }
  return clean;
}

export function matchBotCommandReply(
  incomingText: string,
  commands: BotCommandRule[],
  botName: string
): string | null {
  const normalized = incomingText.trim().toLowerCase();
  if (!normalized) return null;

  for (const rule of commands) {
    if (!rule.enabled) continue;
    if (rule.trigger.trim().toLowerCase() === normalized) {
      return rule.response.replace(/\{bot_name\}/g, botName || 'البوت');
    }
  }
  return null;
}

export type WhatsAppBotStatus =
  | 'idle'
  | 'disconnected'
  | 'generating_code'
  | 'connecting'
  | 'awaiting_pairing'
  | 'awaiting_qr'
  | 'connected'
  | 'reconnecting'
  | 'stopped'
  | 'expired'
  | 'error';

export function getBotStatusLabel(status: WhatsAppBotStatus | string): {
  label: string;
  tone: 'emerald' | 'gold' | 'amber' | 'red' | 'neutral';
} {
  switch (status) {
    case 'connected':
      return { label: 'متصل بنجاح', tone: 'emerald' };
    case 'generating_code':
    case 'connecting':
      return { label: 'جاري إنشاء كود الربط', tone: 'gold' };
    case 'awaiting_pairing':
    case 'awaiting_qr':
      return { label: 'في انتظار الربط', tone: 'gold' };
    case 'reconnecting':
      return { label: 'جاري إعادة الاتصال', tone: 'amber' };
    case 'stopped':
      return { label: 'متوقف', tone: 'neutral' };
    case 'error':
      return { label: 'حدث خطأ', tone: 'red' };
    case 'expired':
      return { label: 'انتهت صلاحية الكود', tone: 'amber' };
    case 'disconnected':
    case 'idle':
    default:
      return { label: 'غير متصل', tone: 'neutral' };
  }
}

export function getTicketStatusLabel(status: string): string {
  switch (status) {
    case 'new':
      return 'جديدة';
    case 'in_review':
      return 'قيد المراجعة';
    case 'replied':
      return 'تم الرد';
    case 'closed':
      return 'مغلقة';
    default:
      return status;
  }
}
