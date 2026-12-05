import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  db,
  UPLOADS_DIR,
  WORKSPACES_DIR,
  WA_AUTH_DIR,
  syncWorkspaceFilesToDb,
  ensureWorkspaceWritableBySandbox,
  backupDatabase,
} from './server/db.ts';
import {
  hashPassword,
  verifyPassword,
  generateToken,
  hashToken,
  generateSixDigitCode,
  hashOtpCode,
  encryptServerValue,
  decryptServerValue,
  generateTotpSecret,
  verifyTotpCode,
  buildTotpOtpAuthUrl,
  resolveSafeWorkspacePath,
  resolveSafeStoragePath,
  createRateLimiter,
  getClientIp,
} from './server/security.ts';
import {
  isEmailServiceConfigured,
  getMailConfig,
  buildVerificationEmailPayload,
  buildPasswordResetEmailPayload,
  buildWelcomeEmailPayload,
  buildPaymentApprovedEmailPayload,
  buildPaymentRejectedEmailPayload,
  buildTicketReplyEmailPayload,
  buildTestEmailPayload,
} from './server/email.ts';
import {
  startWhatsAppLinkSession,
  stopWhatsAppBotSession,
  disconnectWhatsAppSession,
  appendSessionLog,
  hasEncryptedSessionCreds,
  reconcileUserWhatsAppSessions,
  restorePersistentWhatsAppBots,
  subscribeUserWhatsAppUpdates,
  stopBotSessionsForProject,
  publishProjectRelease,
  removePublishedProjectRelease,
  syncMissingPublishedReleases,
  DEFAULT_BOT_COMMANDS,
} from './server/whatsapp.ts';
import {
  getProjectRuntimeStatus,
  startProjectProcess,
  stopProjectProcess,
  executeSafeTermuxCommand,
  runWorkspaceFile,
} from './server/sandbox.ts';
import {
  issueTermuxWsTicket,
  consumeTermuxWsTicket,
  listTermuxSessions,
  createTermuxSession,
  getTermuxSession,
  killTermuxSession,
  attachWebSocketToTermuxSession,
} from './server/termux-pty.ts';
import {
  isValidEmail,
  normalizeEmail,
  validatePasswordStrength,
  sanitizeInternationalPhone,
  sanitizeRelativeWorkspacePath,
  sanitizeBotCommands,
  formatPriceLabel,
  OTP_EXPIRY_MINUTES,
  OTP_MAX_ATTEMPTS,
  computeOtpExpiryDate,
  evaluateOtpRecordState,
} from './src/utils/validation.ts';
import { normalizeRequestedLinkMethod } from './src/utils/botRuntime.ts';
import {
  canModifyDeveloperTarget,
  normalizeDeveloperRole,
  type DeveloperRole,
} from './src/utils/devRbac.ts';

interface AuthUser {
  id: number;
  name: string;
  email: string;
  email_verified: number;
  role: string;
  is_active: number;
  created_at: string;
}

interface AuthedRequest extends Request {
  user?: AuthUser;
  userSessionId?: number;
  developerActor?: string;
  developerName?: string;
  developerRole?: DeveloperRole;
  developerId?: number | null;
  developerSessionId?: number;
}

const USER_COOKIE = 'elaraby_session';
const DEV_COOKIE = 'elaraby_dev_session';

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

function setSessionCookie(res: Response, req: Request, name: string, token: string, maxAgeSeconds: number): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response, req: Request, name: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function logAudit(
  actorEmail: string,
  action: string,
  targetType = '',
  targetId = '',
  details = '',
  ip = '',
  actorRole = ''
): void {
  let resolvedRole = actorRole;
  if (!resolvedRole && actorEmail && actorEmail !== 'system') {
    const devRow = db
      .prepare('SELECT role FROM developers WHERE email = ?')
      .get(actorEmail.toLowerCase()) as { role: string } | undefined;
    if (devRow?.role) {
      resolvedRole = devRow.role;
    }
  }
  db.prepare(
    'INSERT INTO audit_logs (actor_email, actor_role, action, target_type, target_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(actorEmail, resolvedRole, action, targetType, targetId, details, ip);
}

function createNotification(userId: number, title: string, body: string, type = 'info', linkUrl = '/dashboard'): void {
  db.prepare(
    'INSERT INTO notifications (user_id, title, body, type, link_url) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, title, body, type, linkUrl);
}

function getUserFromRequest(req: Request): { user: AuthUser; sessionId: number } | null {
  const cookies = parseCookies(req);
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
  const token = bearerToken || cookies[USER_COOKIE] || '';
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.id as session_id, u.id, u.name, u.email, u.email_verified, u.role, u.is_active, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND u.is_active = 1`
    )
    .get(tokenHash) as (AuthUser & { session_id: number }) | undefined;

  if (!row) return null;
  db.prepare("UPDATE sessions SET last_active_at = datetime('now') WHERE id = ?").run(row.session_id);
  const { session_id, ...user } = row;
  return { user, sessionId: session_id };
}

function getDeveloperFromRequest(req: Request): {
  actorEmail: string;
  actorName: string;
  role: DeveloperRole;
  developerId: number | null;
  sessionId: number;
} | null {
  const cookies = parseCookies(req);
  const headerToken = typeof req.headers['x-developer-token'] === 'string' ? req.headers['x-developer-token'].trim() : '';
  const token = headerToken || cookies[DEV_COOKIE] || '';
  if (!token) return null;

  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT ds.id, ds.developer_id, ds.actor_email, ds.actor_name, ds.actor_role,
              d.id as dev_id, d.name as dev_name, d.email as dev_email, d.role as dev_role, d.is_active as dev_active
       FROM developer_sessions ds
       LEFT JOIN developers d ON d.id = ds.developer_id
       WHERE ds.token_hash = ? AND ds.expires_at > datetime('now')`
    )
    .get(tokenHash) as
    | {
        id: number;
        developer_id: number | null;
        actor_email: string;
        actor_name: string;
        actor_role: string;
        dev_id: number | null;
        dev_name: string | null;
        dev_email: string | null;
        dev_role: string | null;
        dev_active: number | null;
      }
    | undefined;

  if (!row) return null;

  if (row.developer_id !== null && row.developer_id !== undefined) {
    if (!row.dev_id || row.dev_active !== 1) {
      return null;
    }
    return {
      actorEmail: String(row.dev_email || row.actor_email),
      actorName: String(row.dev_name || row.actor_name || 'Developer'),
      role: normalizeDeveloperRole(row.dev_role || row.actor_role),
      developerId: row.dev_id,
      sessionId: row.id,
    };
  }

  // Fallback for env passcode session before DB row exists
  return {
    actorEmail: row.actor_email,
    actorName: row.actor_name || 'MOHAMMED EL ARABY',
    role: normalizeDeveloperRole(row.actor_role || 'super_admin'),
    developerId: null,
    sessionId: row.id,
  };
}

function verifyMutationCsrf(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const hasHeaderSignal =
    Boolean(req.headers.authorization) ||
    Boolean(req.headers['x-developer-token']) ||
    req.headers['x-requested-with'] === 'XMLHttpRequest';

  if (hasHeaderSignal) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // fall through
    }
  }
  res.status(403).json({ error: 'طلب غير مصرح به (تحقق CSRF)' });
}

function requireUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  const found = getUserFromRequest(req);
  if (!found) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً' });
    return;
  }
  if (!found.user.email_verified) {
    res.status(403).json({ error: 'يجب تأكيد البريد الإلكتروني أولاً لاستخدام هذه الخدمة', requiresVerification: true });
    return;
  }
  req.user = found.user;
  req.userSessionId = found.sessionId;
  next();
}

function requireDeveloper(req: AuthedRequest, res: Response, next: NextFunction): void {
  const dev = getDeveloperFromRequest(req);
  if (!dev) {
    res.status(401).json({ error: 'غير مصرح لك بالوصول إلى صلاحيات المطور' });
    return;
  }
  req.developerActor = dev.actorEmail;
  req.developerName = dev.actorName;
  req.developerRole = dev.role;
  req.developerId = dev.developerId;
  req.developerSessionId = dev.sessionId;
  next();
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (req.developerRole !== 'super_admin') {
    logAudit(
      req.developerActor || 'unknown',
      'FORBIDDEN_SUPER_ADMIN_ATTEMPT',
      'security',
      req.originalUrl,
      'Sub-admin attempted super_admin route',
      getClientIp(req),
      req.developerRole || 'admin'
    );
    res.status(403).json({
      error: 'مرفوض (403 Forbidden): هذه الصلاحية متاحة للمطور الأساسي (Super Admin) فقط',
    });
    return;
  }
  next();
}

function serializeProject(
  row: Record<string, unknown>,
  includeFiles = false,
  hasAccess = false,
  includeBotCode = false
) {
  let features: string[] = [];
  try {
    features = JSON.parse(String(row.features_json || '[]'));
  } catch {
    features = [];
  }
  const base = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    bot_name: row.bot_name,
    category: row.category,
    description: row.description,
    features,
    usage_guide: row.usage_guide,
    commands_guide: String(row.commands_guide || ''),
    ...(includeBotCode ? { bot_code: String(row.bot_code || '') } : {}),
    video_url: row.video_url,
    cover_image: row.cover_image,
    is_paid: Boolean(row.is_paid),
    price: Number(row.price || 0),
    currency: String(row.currency || 'EGP'),
    status: row.status,
    is_active: row.is_active === undefined ? true : Boolean(row.is_active),
    downloads_count: Number(row.downloads_count || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
    has_access: hasAccess || !row.is_paid,
  };
  if (includeFiles) {
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(row.id);
    return { ...base, files };
  }
  return base;
}

function serializePost(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    image_url: String(row.image_url || ''),
    is_published: Boolean(row.is_published),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function serializeService(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    category: String(row.category || ''),
    price_label: String(row.price_label || ''),
    is_visible: Boolean(row.is_visible),
    sort_order: Number(row.sort_order || 0),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function userHasProjectAccess(userId: number | undefined, project: { id: number; is_paid: number }): boolean {
  if (!project.is_paid) return true;
  if (!userId) return false;
  const grant = db
    .prepare('SELECT id FROM user_projects WHERE user_id = ? AND project_id = ?')
    .get(userId, project.id);
  return Boolean(grant);
}

function serializeWhatsAppSession(row: Record<string, unknown>) {
  let commands = DEFAULT_BOT_COMMANDS;
  try {
    const parsed = JSON.parse(String(row.commands_json || '[]'));
    const sanitized = sanitizeBotCommands(parsed);
    if (Array.isArray(parsed) && parsed.length > 0) {
      commands = sanitized;
    } else if (String(row.commands_json || '').trim() === '[]' && row.commands_json !== undefined) {
      commands = [];
    }
  } catch {
    commands = DEFAULT_BOT_COMMANDS;
  }

  let errorLogs: Array<{ time: string; level: string; message: string }> = [];
  try {
    const parsedLogs = JSON.parse(String(row.error_logs_json || '[]'));
    if (Array.isArray(parsedLogs)) {
      errorLogs = parsedLogs;
    }
  } catch {
    errorLogs = [];
  }

  const sessionId = Number(row.id);
  const userId = Number(row.user_id || 0);

  return {
    id: sessionId,
    project_id: Number(row.project_id),
    phone_number: String(row.phone_number || ''),
    link_method: row.link_method === 'qr' ? 'qr' : 'pairing',
    pairing_code: String(row.pairing_code || ''),
    qr_data_url: String(row.qr_data_url || ''),
    status: String(row.status || 'disconnected'),
    status_message: String(row.status_message || ''),
    commands,
    error_logs: errorLogs,
    has_credentials: userId > 0 ? hasEncryptedSessionCreds(userId, sessionId) : false,
    last_connected_at: row.last_connected_at ?? null,
    expires_at: row.expires_at ?? null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
    project_title: String(row.project_title || ''),
    bot_name: String(row.bot_name || ''),
  };
}

function makeSafeMulter(subFolder: 'covers' | 'posts' | 'videos' | 'proofs' | 'tickets', allowedExts: Set<string>, maxBytes: number) {
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      const dest = path.join(UPLOADS_DIR, subFolder);
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  });

  return multer({
    storage,
    limits: { fileSize: maxBytes },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!allowedExts.has(ext)) {
        cb(new Error('نوع الملف غير مدعوم'));
        return;
      }
      cb(null, true);
    },
  });
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const VIDEO_EXTS = new Set(['.mp4', '.webm']);
const uploadProof = makeSafeMulter('proofs', IMAGE_EXTS, 5 * 1024 * 1024);
const uploadTicketAttachment = makeSafeMulter('tickets', IMAGE_EXTS, 5 * 1024 * 1024);
const uploadProjectCover = makeSafeMulter('covers', IMAGE_EXTS, 5 * 1024 * 1024);
const uploadPostImage = makeSafeMulter('posts', IMAGE_EXTS, 5 * 1024 * 1024);
const uploadProjectVideo = makeSafeMulter('videos', VIDEO_EXTS, 40 * 1024 * 1024);
const uploadWorkspaceFiles = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 25 } });

const authLimiter = createRateLimiter({
  keyPrefix: 'auth',
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  message: 'تم تجاوز الحد المسموح لمحاولات تسجيل الدخول. يرجى المحاولة بعد قليل.',
});

const otpCodeLimiter = createRateLimiter({
  keyPrefix: 'otp_send',
  windowMs: 10 * 60 * 1000,
  maxRequests: 5,
  message: 'تم إرسال عدة أكواد مؤخراً. يرجى الانتظار بضع دقائق قبل إعادة الإرسال.',
});

const whatsappLimiter = createRateLimiter({
  keyPrefix: 'wa_pair',
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'تم إرسال عدة طلبات ربط واتساب متتالية. يرجى الانتظار قليلاً لمنع الحظر.',
});

const devLoginLimiter = createRateLimiter({
  keyPrefix: 'dev_login',
  windowMs: 15 * 60 * 1000,
  maxRequests: 8,
  message: 'محاولات دخول متكررة. تم تقييد الدخول مؤقتاً لحماية لوحة المطور.',
});

async function startServer() {
  syncMissingPublishedReleases();
  restorePersistentWhatsAppBots();
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', verifyMutationCsrf);

  // Serve public project/post media safely (covers, posts & explanation videos)
  app.get('/api/public-media/:folder/:filename', (req, res) => {
    const { folder, filename } = req.params;
    if (folder !== 'covers' && folder !== 'videos' && folder !== 'posts') {
      res.status(404).end();
      return;
    }
    const resolved = resolveSafeStoragePath(path.join(UPLOADS_DIR, folder), filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.sendFile(resolved);
  });

  // Serve private uploaded files (payment proofs & ticket attachments) strictly to owner or developer
  app.get('/api/private-media/:folder/:filename', (req, res) => {
    const { folder, filename } = req.params;
    if (folder !== 'proofs' && folder !== 'tickets') {
      res.status(404).end();
      return;
    }
    const dev = getDeveloperFromRequest(req);
    const userFound = getUserFromRequest(req);
    if (!dev && !userFound) {
      res.status(401).json({ error: 'غير مصرح' });
      return;
    }

    const dbRelPath = `/api/private-media/${folder}/${path.basename(filename)}`;
    if (!dev && userFound) {
      if (folder === 'proofs') {
        const owned = db
          .prepare('SELECT id FROM payments WHERE user_id = ? AND proof_image_path = ?')
          .get(userFound.user.id, dbRelPath);
        if (!owned) {
          res.status(403).json({ error: 'غير مصرح بعرض هذا الملف' });
          return;
        }
      } else {
        const ownedTicket = db
          .prepare(
            `SELECT t.id FROM support_tickets t
             LEFT JOIN ticket_replies r ON r.ticket_id = t.id
             WHERE t.user_id = ? AND (t.attachment_path = ? OR r.attachment_path = ?)`
          )
          .get(userFound.user.id, dbRelPath, dbRelPath);
        if (!ownedTicket) {
          res.status(403).json({ error: 'غير مصرح بعرض هذا الملف' });
          return;
        }
      }
    }

    const resolved = resolveSafeStoragePath(path.join(UPLOADS_DIR, folder), filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.sendFile(resolved);
  });

  // Public Bootstrap & Catalog
  app.get('/api/public/bootstrap', (req, res) => {
    const userFound = getUserFromRequest(req);
    const settingsRows = db
      .prepare('SELECT key, value FROM site_settings WHERE is_secret = 0')
      .all() as Array<{ key: string; value: string }>;
    const settings: Record<string, string> = {};
    for (const r of settingsRows) settings[r.key] = r.value;

    const paymentMethods = db
      .prepare('SELECT id, name, code, account_number, instructions FROM payment_methods WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
      .all();

    const projectRows = db
      .prepare("SELECT * FROM projects WHERE status = 'published' ORDER BY created_at DESC, id DESC")
      .all() as Array<Record<string, unknown>>;

    const projects = projectRows.map((row) =>
      serializeProject(
        row,
        false,
        userHasProjectAccess(userFound?.user.id, { id: Number(row.id), is_paid: Number(row.is_paid) })
      )
    );

    const categories = Array.from(new Set(projects.map((p) => String(p.category))));

    const posts = db
      .prepare('SELECT * FROM posts WHERE is_published = 1 ORDER BY id DESC LIMIT 12')
      .all()
      .map((r) => serializePost(r as Record<string, unknown>));

    const services = db
      .prepare('SELECT * FROM services WHERE is_visible = 1 ORDER BY sort_order ASC, id ASC')
      .all()
      .map((r) => serializeService(r as Record<string, unknown>));

    res.json({
      settings,
      paymentMethods,
      projects,
      categories,
      posts,
      services,
      emailConfigured: isEmailServiceConfigured(),
    });
  });

  app.get('/api/projects/:id', (req, res) => {
    const userFound = getUserFromRequest(req);
    const idOrSlug = req.params.id;
    const row = db
      .prepare("SELECT * FROM projects WHERE (id = ? OR slug = ?) AND status = 'published'")
      .get(Number(idOrSlug) || -1, idOrSlug) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const hasAccess = userHasProjectAccess(userFound?.user.id, {
      id: Number(row.id),
      is_paid: Number(row.is_paid),
    });

    const pendingPayment = userFound
      ? db
          .prepare("SELECT id, status, created_at FROM payments WHERE user_id = ? AND project_id = ? ORDER BY id DESC LIMIT 1")
          .get(userFound.user.id, row.id)
      : null;

    res.json({
      project: serializeProject(row, true, hasAccess),
      pendingPayment,
    });
  });

  app.get('/api/projects/:id/download', async (req, res) => {
    const userFound = getUserFromRequest(req);
    const dev = getDeveloperFromRequest(req);
    const row = db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(Number(req.params.id)) as Record<string, unknown> | undefined;

    if (!row || (row.status !== 'published' && !dev)) {
      res.status(404).json({ error: 'المشروع غير متاح' });
      return;
    }

    const isPaid = Boolean(row.is_paid);
    if (isPaid && !dev) {
      if (!userFound || !userFound.user.email_verified) {
        res.status(401).json({ error: 'يرجى تسجيل الدخول لتنزيل المشروع' });
        return;
      }
      if (!userHasProjectAccess(userFound.user.id, { id: Number(row.id), is_paid: 1 })) {
        res.status(403).json({ error: 'لا يمكنك تنزيل ملفات المشروع المدفوع قبل تأكيد الدفع من المطور' });
        return;
      }
    }

    const wsRoot = path.resolve(WORKSPACES_DIR, String(row.workspace_dir));
    if (!wsRoot.startsWith(WORKSPACES_DIR + path.sep) || !fs.existsSync(wsRoot)) {
      res.status(404).json({ error: 'ملفات المشروع غير متوفرة حالياً' });
      return;
    }

    const zip = new JSZip();
    function addDir(dir: string, relBase: string) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.git' ||
          entry.name === '.termux_history' ||
          entry.name === '.bash_history' ||
          entry.name === '.cache' ||
          entry.name === '.npm' ||
          entry.isSymbolicLink()
        ) {
          continue;
        }
        const abs = path.join(dir, entry.name);
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          addDir(abs, rel);
        } else {
          zip.file(rel, fs.readFileSync(abs));
        }
      }
    }
    addDir(wsRoot, '');

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    db.prepare('UPDATE projects SET downloads_count = downloads_count + 1 WHERE id = ?').run(row.id);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${String(row.slug)}.zip"`);
    res.send(buffer);
  });

  // Authentication Routes (Email-only, 6-digit single-use 10-minute OTP)
  app.get('/api/auth/email-status', (_req, res) => {
    res.json({
      emailConfigured: isEmailServiceConfigured(),
      expiresInMinutes: OTP_EXPIRY_MINUTES,
    });
  });

  app.post('/api/auth/register', authLimiter, (req, res) => {
    const { name, email, password, confirmPassword } = req.body || {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'يرجى إدخال الاسم الكامل (حرفين على الأقل)' });
      return;
    }
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'كلمة المرور وتأكيد كلمة المرور غير متطابقتين' });
      return;
    }
    const strength = validatePasswordStrength(String(password || ''));
    if (!strength.valid) {
      res.status(400).json({ error: strength.error });
      return;
    }

    const cleanEmail = normalizeEmail(email);
    const existing = db.prepare('SELECT id, email_verified FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number; email_verified: number }
      | undefined;

    if (existing && existing.email_verified) {
      res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل ومفعل بالفعل' });
      return;
    }

    const passwordHash = hashPassword(password);
    let userId: number;
    if (existing) {
      db.prepare("UPDATE users SET name = ?, password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
        name.trim(),
        passwordHash,
        existing.id
      );
      userId = existing.id;
    } else {
      const insert = db
        .prepare('INSERT INTO users (name, email, password_hash, email_verified) VALUES (?, ?, ?, 0)')
        .run(name.trim(), cleanEmail, passwordHash);
      userId = Number(insert.lastInsertRowid);
    }

    // Invalidate old codes for verify_email so only the latest code is active
    db.prepare(
      "UPDATE verification_codes SET used_at = datetime('now') WHERE user_id = ? AND purpose = 'verify_email' AND used_at IS NULL"
    ).run(userId);

    const code = generateSixDigitCode();
    const codeHash = hashOtpCode(cleanEmail, code);
    const expiresAt = computeOtpExpiryDate();

    db.prepare(
      'INSERT INTO verification_codes (user_id, email, code_hash, purpose, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, cleanEmail, codeHash, 'verify_email', expiresAt);

    logAudit(cleanEmail, 'USER_REGISTER', 'user', String(userId), 'otp_issued', getClientIp(req));

    res.status(201).json({
      requiresVerification: true,
      email: cleanEmail,
      emailConfigured: true,
      expiresInMinutes: OTP_EXPIRY_MINUTES,
      emailDispatch: buildVerificationEmailPayload(cleanEmail, name.trim(), code),
      message: `تم إنشاء الحساب وإصدار رمز التحقق المكون من 6 أرقام (صالح لمدة ${OTP_EXPIRY_MINUTES} دقائق).`,
    });
  });

  app.post('/api/auth/resend-code', otpCodeLimiter, (req, res) => {
    const { email, purpose = 'verify_email' } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'بريد إلكتروني غير صالح' });
      return;
    }
    if (purpose !== 'verify_email' && purpose !== 'reset_password') {
      res.status(400).json({ error: 'نوع طلب الرمز غير صالح' });
      return;
    }

    const cleanEmail = normalizeEmail(email);
    const user = db.prepare('SELECT id, name, email_verified FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number; name: string; email_verified: number }
      | undefined;

    if (!user) {
      res.status(404).json({ error: 'لا يوجد حساب مسجل بهذا البريد' });
      return;
    }
    if (purpose === 'verify_email' && user.email_verified) {
      res.status(400).json({ error: 'البريد الإلكتروني مؤكد بالفعل' });
      return;
    }

    db.prepare(
      "UPDATE verification_codes SET used_at = datetime('now') WHERE user_id = ? AND purpose = ? AND used_at IS NULL"
    ).run(user.id, purpose);

    const code = generateSixDigitCode();
    const codeHash = hashOtpCode(cleanEmail, code);
    const expiresAt = computeOtpExpiryDate();

    db.prepare(
      'INSERT INTO verification_codes (user_id, email, code_hash, purpose, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, cleanEmail, codeHash, purpose, expiresAt);

    const emailDispatch =
      purpose === 'reset_password'
        ? buildPasswordResetEmailPayload(cleanEmail, user.name, code)
        : buildVerificationEmailPayload(cleanEmail, user.name, code);

    res.json({
      emailConfigured: true,
      expiresInMinutes: OTP_EXPIRY_MINUTES,
      emailDispatch,
      message: `تم إصدار رمز تحقق جديد صالح لمدة ${OTP_EXPIRY_MINUTES} دقائق.`,
    });
  });

  app.post('/api/auth/verify-email', authLimiter, async (req, res) => {
    const { email, code } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email) || typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكود التحقق المكون من 6 أرقام' });
      return;
    }
    const cleanEmail = normalizeEmail(email);
    const cleanCode = code.trim();

    const record = db
      .prepare(
        `SELECT * FROM verification_codes
         WHERE email = ? AND purpose = 'verify_email'
         ORDER BY id DESC LIMIT 1`
      )
      .get(cleanEmail) as
      | { id: number; user_id: number; code_hash: string; expires_at: string; attempts: number; used_at: string | null }
      | undefined;

    const state = evaluateOtpRecordState(record);
    if (!state.valid || !record) {
      if (record && !record.used_at && (state.reason === 'expired' || state.reason === 'attempts_exceeded')) {
        db.prepare("UPDATE verification_codes SET used_at = datetime('now') WHERE id = ?").run(record.id);
      }
      res.status(400).json({ error: state.error });
      return;
    }

    const incomingHash = hashOtpCode(cleanEmail, cleanCode);
    if (!crypto.timingSafeEqual(Buffer.from(incomingHash, 'hex'), Buffer.from(record.code_hash, 'hex'))) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        db.prepare("UPDATE verification_codes SET attempts = ?, used_at = datetime('now') WHERE id = ?").run(
          nextAttempts,
          record.id
        );
      } else {
        db.prepare('UPDATE verification_codes SET attempts = ? WHERE id = ?').run(nextAttempts, record.id);
      }
      res.status(400).json({ error: 'كود التحقق غير صحيح' });
      return;
    }

    db.prepare("UPDATE verification_codes SET used_at = datetime('now') WHERE id = ?").run(record.id);
    db.prepare("UPDATE users SET email_verified = 1, updated_at = datetime('now') WHERE id = ?").run(record.user_id);

    const user = db
      .prepare('SELECT id, name, email, email_verified, role, is_active, created_at FROM users WHERE id = ?')
      .get(record.user_id) as AuthUser;

    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO sessions (user_id, token_hash, user_agent, ip_address, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, hashToken(rawToken), String(req.headers['user-agent'] || '').slice(0, 200), getClientIp(req), expiresAt);

    createNotification(
      user.id,
      'تم تفعيل حسابك بنجاح',
      'مرحباً بك في منصة MOHAMMED EL ARABY. يمكنك الآن استخدام جميع خدمات المنصة.',
      'success',
      '/dashboard'
    );
    setSessionCookie(res, req, USER_COOKIE, rawToken, 7 * 24 * 60 * 60);
    logAudit(user.email, 'USER_EMAIL_VERIFIED', 'user', String(user.id), '', getClientIp(req));

    res.json({
      user,
      token: rawToken,
      emailDispatch: buildWelcomeEmailPayload(user.email, user.name),
    });
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email) || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور' });
      return;
    }

    const cleanEmail = normalizeEmail(email);
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
      | (AuthUser & { password_hash: string })
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      logAudit(cleanEmail, 'USER_LOGIN_FAILED', 'user', '', 'invalid_credentials', getClientIp(req));
      res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة' });
      return;
    }

    if (!user.is_active) {
      res.status(403).json({ error: 'تم إيقاف هذا الحساب. يرجى التواصل مع الدعم الفني' });
      return;
    }

    if (!user.email_verified) {
      res.status(403).json({
        error: 'الحساب مسجل ولكنه غير مفعل بعد. يرجى تأكيد بريدك الإلكتروني بالكود.',
        requiresVerification: true,
        email: user.email,
      });
      return;
    }

    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO sessions (user_id, token_hash, user_agent, ip_address, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, hashToken(rawToken), String(req.headers['user-agent'] || '').slice(0, 200), getClientIp(req), expiresAt);

    setSessionCookie(res, req, USER_COOKIE, rawToken, 7 * 24 * 60 * 60);
    logAudit(user.email, 'USER_LOGIN_SUCCESS', 'user', String(user.id), '', getClientIp(req));

    const { password_hash: _ph, ...safeUser } = user;
    res.json({ user: safeUser, token: rawToken });
  });

  app.post('/api/auth/forgot-password', otpCodeLimiter, (req, res) => {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
      return;
    }
    const cleanEmail = normalizeEmail(email);
    const user = db.prepare('SELECT id, name FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number; name: string }
      | undefined;

    if (!user) {
      res.status(404).json({ error: 'لا يوجد حساب مرتبط بهذا البريد الإلكتروني' });
      return;
    }

    db.prepare(
      "UPDATE verification_codes SET used_at = datetime('now') WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL"
    ).run(user.id);

    const code = generateSixDigitCode();
    const expiresAt = computeOtpExpiryDate();
    db.prepare(
      'INSERT INTO verification_codes (user_id, email, code_hash, purpose, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(user.id, cleanEmail, hashOtpCode(cleanEmail, code), 'reset_password', expiresAt);

    res.json({
      emailConfigured: true,
      expiresInMinutes: OTP_EXPIRY_MINUTES,
      emailDispatch: buildPasswordResetEmailPayload(cleanEmail, user.name, code),
      message: `تم إصدار رمز استعادة كلمة المرور (صالح لمدة ${OTP_EXPIRY_MINUTES} دقائق).`,
    });
  });

  app.post('/api/auth/reset-password', authLimiter, (req, res) => {
    const { email, code, newPassword, confirmPassword } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email) || typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
      res.status(400).json({ error: 'يرجى إدخال البريد والكود المكون من 6 أرقام' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'كلمتا المرور غير متطابقتين' });
      return;
    }
    const strength = validatePasswordStrength(String(newPassword || ''));
    if (!strength.valid) {
      res.status(400).json({ error: strength.error });
      return;
    }

    const cleanEmail = normalizeEmail(email);
    const record = db
      .prepare(
        `SELECT * FROM verification_codes
         WHERE email = ? AND purpose = 'reset_password'
         ORDER BY id DESC LIMIT 1`
      )
      .get(cleanEmail) as
      | { id: number; user_id: number; code_hash: string; expires_at: string; attempts: number; used_at: string | null }
      | undefined;

    const state = evaluateOtpRecordState(record);
    if (!state.valid || !record) {
      if (record && !record.used_at && (state.reason === 'expired' || state.reason === 'attempts_exceeded')) {
        db.prepare("UPDATE verification_codes SET used_at = datetime('now') WHERE id = ?").run(record.id);
      }
      res.status(400).json({ error: state.error });
      return;
    }

    const incomingHash = hashOtpCode(cleanEmail, code.trim());
    if (!crypto.timingSafeEqual(Buffer.from(incomingHash, 'hex'), Buffer.from(record.code_hash, 'hex'))) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        db.prepare("UPDATE verification_codes SET attempts = ?, used_at = datetime('now') WHERE id = ?").run(
          nextAttempts,
          record.id
        );
      } else {
        db.prepare('UPDATE verification_codes SET attempts = ? WHERE id = ?').run(nextAttempts, record.id);
      }
      res.status(400).json({ error: 'كود الاستعادة غير صحيح' });
      return;
    }

    db.prepare("UPDATE verification_codes SET used_at = datetime('now') WHERE id = ?").run(record.id);
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      hashPassword(newPassword),
      record.user_id
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(record.user_id);
    logAudit(cleanEmail, 'USER_PASSWORD_RESET', 'user', String(record.user_id), '', getClientIp(req));

    res.json({ message: 'تم تحديث كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.' });
  });

  app.get('/api/auth/me', (req, res) => {
    const found = getUserFromRequest(req);
    if (!found) {
      res.json({ user: null, unreadNotifications: 0 });
      return;
    }
    const unread = db
      .prepare('SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(found.user.id) as { count: number };
    res.json({ user: found.user, unreadNotifications: unread.count });
  });

  app.post('/api/auth/logout', (req, res) => {
    const found = getUserFromRequest(req);
    if (found) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(found.sessionId);
    }
    clearSessionCookie(res, req, USER_COOKIE);
    res.json({ ok: true });
  });

  // User Dashboard & Account Management
  app.get('/api/user/dashboard', requireUser, (req: AuthedRequest, res) => {
    const userId = req.user!.id;

    const myProjects = db
      .prepare(
        `SELECT p.*, up.access_type, up.granted_at
         FROM user_projects up
         JOIN projects p ON p.id = up.project_id
         WHERE up.user_id = ? AND p.status != 'hidden'
         ORDER BY up.granted_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const payments = db
      .prepare(
        `SELECT pay.*, p.title as project_title, pm.name as payment_method_name
         FROM payments pay
         JOIN projects p ON p.id = pay.project_id
         JOIN payment_methods pm ON pm.id = pay.payment_method_id
         WHERE pay.user_id = ?
         ORDER BY pay.created_at DESC`
      )
      .all(userId);

    const tickets = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId);

    const notifications = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
      .all(userId);

    const sessions = db
      .prepare('SELECT id, user_agent, ip_address, created_at, last_active_at, expires_at FROM sessions WHERE user_id = ? ORDER BY last_active_at DESC')
      .all(userId);

    reconcileUserWhatsAppSessions(userId);
    reconcileUserWhatsAppSessions(userId);
    const whatsappSessionRows = db
      .prepare(
        `SELECT ws.id, ws.user_id, ws.project_id, ws.phone_number, ws.link_method, ws.pairing_code, ws.qr_data_url,
                ws.status, ws.status_message, ws.commands_json, ws.error_logs_json, ws.last_connected_at, ws.expires_at,
                ws.created_at, ws.updated_at, p.title as project_title, p.bot_name
         FROM whatsapp_sessions ws
         JOIN projects p ON p.id = ws.project_id
         WHERE ws.user_id = ?
         ORDER BY ws.updated_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    res.json({
      user: req.user,
      currentSessionId: req.userSessionId,
      myProjects: myProjects.map((row) => ({
        ...serializeProject(row, true, true),
        access_type: row.access_type,
        granted_at: row.granted_at,
      })),
      payments,
      tickets,
      notifications,
      sessions,
      whatsappSessions: whatsappSessionRows.map(serializeWhatsAppSession),
    });
  });

  app.patch('/api/user/profile', requireUser, (req: AuthedRequest, res) => {
    const { name } = req.body || {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'الاسم غير صالح' });
      return;
    }
    db.prepare("UPDATE users SET name = ?, updated_at = datetime('now') WHERE id = ?").run(
      name.trim(),
      req.user!.id
    );
    const updated = db
      .prepare('SELECT id, name, email, email_verified, role, is_active, created_at FROM users WHERE id = ?')
      .get(req.user!.id);
    res.json({ user: updated });
  });

  app.post('/api/user/change-password', requireUser, (req: AuthedRequest, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'كلمتا المرور غير متطابقتين' });
      return;
    }
    const strength = validatePasswordStrength(String(newPassword || ''));
    if (!strength.valid) {
      res.status(400).json({ error: strength.error });
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string };
    if (!verifyPassword(String(currentPassword || ''), row.password_hash)) {
      res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة' });
      return;
    }
    db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      hashPassword(newPassword),
      req.user!.id
    );
    res.json({ message: 'تم تغيير كلمة المرور بنجاح' });
  });

  app.delete('/api/user/sessions/:id', requireUser, (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(sessionId, req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/user/notifications/read', requireUser, (req: AuthedRequest, res) => {
    const { notificationId } = req.body || {};
    if (notificationId) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
        Number(notificationId),
        req.user!.id
      );
    } else {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
    }
    res.json({ ok: true });
  });

  // Free project claim & Paid project purchase submission
  app.post('/api/projects/:id/claim-free', requireUser, (req: AuthedRequest, res) => {
    const project = db
      .prepare("SELECT * FROM projects WHERE id = ? AND status = 'published'")
      .get(Number(req.params.id)) as { id: number; title: string; is_paid: number } | undefined;

    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    if (project.is_paid) {
      res.status(400).json({ error: 'هذا المشروع مدفوع ويتطلب إتمام الدفع ومراجعة المطور' });
      return;
    }

    db.prepare(
      "INSERT OR IGNORE INTO user_projects (user_id, project_id, access_type) VALUES (?, ?, 'free')"
    ).run(req.user!.id, project.id);

    createNotification(
      req.user!.id,
      'تمت إضافة مشروع مجاني إلى حسابك',
      `أصبح مشروع "${project.title}" متاحاً الآن في قائمة مشاريعك.`,
      'success',
      '/dashboard'
    );

    res.json({ ok: true, message: 'تمت إضافة المشروع إلى حسابك بنجاح' });
  });

  app.post(
    '/api/payments/submit',
    requireUser,
    uploadProof.single('proofImage'),
    (req: AuthedRequest, res) => {
      const projectId = Number(req.body?.projectId);
      const paymentMethodId = Number(req.body?.paymentMethodId);
      const transactionNote = String(req.body?.transactionNote || '').trim().slice(0, 500);

      if (!req.file) {
        res.status(400).json({ error: 'يرجى رفع صورة إثبات التحويل' });
        return;
      }

      const project = db
        .prepare("SELECT * FROM projects WHERE id = ? AND status = 'published'")
        .get(projectId) as { id: number; title: string; is_paid: number; price: number; currency: string } | undefined;

      if (!project || !project.is_paid) {
        res.status(400).json({ error: 'المشروع المحدد غير صالح للدفع' });
        return;
      }

      const method = db
        .prepare('SELECT * FROM payment_methods WHERE id = ? AND is_active = 1')
        .get(paymentMethodId) as { id: number; name: string } | undefined;
      if (!method) {
        res.status(400).json({ error: 'وسيلة الدفع المختارة غير متاحة' });
        return;
      }

      const proofRelUrl = `/api/private-media/proofs/${path.basename(req.file.filename)}`;
      const insert = db
        .prepare(
          `INSERT INTO payments (user_id, project_id, payment_method_id, amount, currency, proof_image_path, transaction_note, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
        )
        .run(req.user!.id, project.id, method.id, project.price, project.currency, proofRelUrl, transactionNote);

      createNotification(
        req.user!.id,
        'تم استلام طلب الدفع قيد المراجعة',
        `طلب شراء "${project.title}" قيد المراجعة الآن من المطور ولن يتم تفعيل الملفات قبل تأكيد التحويل.`,
        'info',
        '/dashboard'
      );

      logAudit(req.user!.email, 'PAYMENT_SUBMITTED', 'payment', String(insert.lastInsertRowid), project.title, getClientIp(req));

      res.status(201).json({
        paymentId: Number(insert.lastInsertRowid),
        status: 'pending',
        message: 'تم إرسال طلب الدفع وإثبات التحويل بنجاح. سيتم تفعيل المشروع تلقائياً بعد مراجعة المطور.',
      });
    }
  );

  // Support Tickets (Strictly Ticket-Based, No Live Chat)
  app.get('/api/tickets', requireUser, (req: AuthedRequest, res) => {
    const tickets = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC')
      .all(req.user!.id);
    res.json({ tickets });
  });

  app.get('/api/tickets/:id', requireUser, (req: AuthedRequest, res) => {
    const ticket = db
      .prepare('SELECT * FROM support_tickets WHERE id = ? AND user_id = ?')
      .get(Number(req.params.id), req.user!.id);
    if (!ticket) {
      res.status(404).json({ error: 'التذكرة غير موجودة' });
      return;
    }
    const replies = db
      .prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC')
      .all(Number(req.params.id));
    res.json({ ticket, replies });
  });

  app.post(
    '/api/tickets',
    requireUser,
    uploadTicketAttachment.single('attachment'),
    (req: AuthedRequest, res) => {
      const subject = String(req.body?.subject || '').trim();
      const category = String(req.body?.category || '').trim();
      const message = String(req.body?.message || '').trim();

      if (subject.length < 3 || message.length < 5 || !category) {
        res.status(400).json({ error: 'يرجى كتابة عنوان المشكلة، نوعها، وتفاصيلها بشكل واضح' });
        return;
      }

      const attachmentPath = req.file ? `/api/private-media/tickets/${path.basename(req.file.filename)}` : '';
      const insert = db
        .prepare(
          `INSERT INTO support_tickets (user_id, subject, category, message, attachment_path, status)
           VALUES (?, ?, ?, ?, ?, 'new')`
        )
        .run(req.user!.id, subject.slice(0, 200), category.slice(0, 80), message.slice(0, 4000), attachmentPath);

      const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(insert.lastInsertRowid);
      logAudit(req.user!.email, 'TICKET_CREATED', 'ticket', String(insert.lastInsertRowid), subject, getClientIp(req));
      res.status(201).json({ ticket });
    }
  );

  app.post(
    '/api/tickets/:id/replies',
    requireUser,
    uploadTicketAttachment.single('attachment'),
    (req: AuthedRequest, res) => {
      const ticketId = Number(req.params.id);
      const ticket = db
        .prepare('SELECT * FROM support_tickets WHERE id = ? AND user_id = ?')
        .get(ticketId, req.user!.id) as { id: number; status: string } | undefined;

      if (!ticket) {
        res.status(404).json({ error: 'التذكرة غير موجودة' });
        return;
      }
      if (ticket.status === 'closed') {
        res.status(400).json({ error: 'هذه التذكرة مغلقة ولا يمكن الرد عليها' });
        return;
      }
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'يرجى كتابة نص الرد' });
        return;
      }
      const attachmentPath = req.file ? `/api/private-media/tickets/${path.basename(req.file.filename)}` : '';
      db.prepare(
        `INSERT INTO ticket_replies (ticket_id, sender_id, sender_role, sender_name, message, attachment_path)
         VALUES (?, ?, 'user', ?, ?, ?)`
      ).run(ticketId, req.user!.id, req.user!.name, message.slice(0, 4000), attachmentPath);

      db.prepare("UPDATE support_tickets SET status = 'in_review', updated_at = datetime('now') WHERE id = ?").run(
        ticketId
      );
      const replies = db.prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC').all(ticketId);
      res.status(201).json({ replies });
    }
  );

  // WhatsApp Linking & Bot Control Service (Pairing Code + QR Code, Real Baileys, Per-User Isolated & Encrypted)
  const WHATSAPP_SESSION_SELECT = `
    SELECT ws.id, ws.user_id, ws.project_id, ws.phone_number, ws.link_method, ws.pairing_code, ws.qr_data_url,
           ws.status, ws.status_message, ws.commands_json, ws.error_logs_json, ws.last_connected_at, ws.expires_at,
           ws.created_at, ws.updated_at, p.title as project_title, p.bot_name
    FROM whatsapp_sessions ws
    JOIN projects p ON p.id = ws.project_id
  `;

  app.get('/api/whatsapp/stream', requireUser, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');

    const pushSession = (sessionId: number) => {
      try {
        const row = db
          .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
          .get(sessionId, userId) as Record<string, unknown> | undefined;
        if (!row) return;
        const payload = JSON.stringify({ session: serializeWhatsAppSession(row) });
        res.write(`event: session\ndata: ${payload}\n\n`);
      } catch {
        // ignore write errors on closing stream
      }
    };

    const unsubscribe = subscribeUserWhatsAppUpdates(userId, pushSession);
    try {
      const existingRows = db
        .prepare('SELECT id FROM whatsapp_sessions WHERE user_id = ? ORDER BY updated_at DESC')
        .all(userId) as Array<{ id: number }>;
      for (const r of existingRows) {
        pushSession(r.id);
      }
    } catch {
      // ignore initial SSE snapshot error
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // ignore
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  app.get('/api/whatsapp/sessions', requireUser, (req: AuthedRequest, res) => {
    reconcileUserWhatsAppSessions(req.user!.id);
    const rows = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.user_id = ? ORDER BY ws.updated_at DESC`)
      .all(req.user!.id) as Array<Record<string, unknown>>;
    res.json({ sessions: rows.map(serializeWhatsAppSession) });
  });

  // Create an isolated bot session ("إضافة بوت") and immediately launch Sandbox node whatsapp.js
  app.post('/api/whatsapp/bots', requireUser, async (req: AuthedRequest, res) => {
    const projectId = Number(req.body?.projectId);
    const linkMethod = normalizeRequestedLinkMethod(
      req.body?.linkMethod ?? req.body?.method,
      'pairing'
    );
    const rawPhone = String(req.body?.phoneNumber || '');
    const autoStart = req.body?.autoStart !== false;

    const project = db
      .prepare("SELECT * FROM projects WHERE id = ? AND status = 'published'")
      .get(projectId) as { id: number; title: string; bot_name: string; is_paid: number; is_active?: number } | undefined;

    if (!project || project.is_active === 0) {
      res.status(404).json({ error: 'البوت غير متصل — المشروع غير منشور أو غير متاح حالياً' });
      return;
    }

    if (!userHasProjectAccess(req.user!.id, { id: project.id, is_paid: project.is_paid })) {
      res.status(403).json({ error: 'يجب شراء هذا البوت وتأكيد الدفع قبل إضافته وتشغيله' });
      return;
    }

    const phoneCheck = sanitizeInternationalPhone(rawPhone);
    if (!phoneCheck.valid) {
      res.status(400).json({ error: phoneCheck.error });
      return;
    }

    const initialStatus = autoStart ? 'generating_code' : 'disconnected';
    const initialMsg = autoStart
      ? 'جاري تشغيل البوت داخل الحاوية المعزولة وتوليد كود الربط...'
      : 'جاهز للتشغيل — اضغط على تشغيل البوت لإنشاء كود الربط';

    const insert = db
      .prepare(
        `INSERT INTO whatsapp_sessions
         (user_id, project_id, phone_number, link_method, status, status_message, auth_dir, commands_json, error_logs_json)
         VALUES (?, ?, ?, ?, ?, ?, '', ?, '[]')`
      )
      .run(
        req.user!.id,
        project.id,
        phoneCheck.digits,
        linkMethod,
        initialStatus,
        initialMsg,
        JSON.stringify(DEFAULT_BOT_COMMANDS)
      );

    const sessionId = Number(insert.lastInsertRowid);
    const authRelDir = path.join(`user_${req.user!.id}`, `session_${sessionId}`);
    db.prepare('UPDATE whatsapp_sessions SET auth_dir = ? WHERE id = ? AND user_id = ?').run(
      authRelDir,
      sessionId,
      req.user!.id
    );
    appendSessionLog(
      sessionId,
      'info',
      `تم إنشاء جلسة بوت مستقلة ومشفرة للبوت (${project.bot_name}) برقم +${phoneCheck.digits}.`
    );

    if (autoStart) {
      const startPromise = startWhatsAppLinkSession({
        sessionId,
        userId: req.user!.id,
        projectId: project.id,
        method: linkMethod,
        phoneDigits: phoneCheck.digits,
        freshLink: true,
        initialStatus: 'generating_code',
      }).catch(() => null);

      // Return quickly so SSE streams stdout PAIRING_CODE / QR_CODE immediately without blocking HTTP
      await Promise.race([
        startPromise,
        new Promise((r) => setTimeout(r, 350)),
      ]);
    }

    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown>;

    res.status(201).json({ session: serializeWhatsAppSession(row) });
  });

  // Start bot or generate fresh QR/Pairing code ("تشغيل البوت")
  app.post('/api/whatsapp/bots/:id/start', requireUser, whatsappLimiter, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id, user_id, project_id, phone_number, link_method FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id) as
      | { id: number; user_id: number; project_id: number; phone_number: string; link_method: 'pairing' | 'qr' }
      | undefined;

    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }

    const project = db
      .prepare('SELECT id, is_paid, status, is_active FROM projects WHERE id = ?')
      .get(owned.project_id) as { id: number; is_paid: number; status: string; is_active: number } | undefined;

    if (!project || project.status !== 'published' || Number(project.is_active) === 0) {
      await stopBotSessionsForProject(owned.project_id, 'تعذر التشغيل: المشروع غير منشور أو متوقف');
      const row = db
        .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
        .get(sessionId, req.user!.id) as Record<string, unknown>;
      res.status(200).json({
        status: 'disconnected',
        statusMessage: 'البوت غير متصل',
        session: serializeWhatsAppSession(row),
      });
      return;
    }

    if (!userHasProjectAccess(req.user!.id, project)) {
      res.status(403).json({ error: 'ليست لديك صلاحية تشغيل هذا البوت حالياً' });
      return;
    }

    const linkMethod = normalizeRequestedLinkMethod(
      req.body?.linkMethod ?? req.body?.method,
      owned.link_method
    );
    const rawPhone = typeof req.body?.phoneNumber === 'string' && req.body.phoneNumber.trim()
      ? req.body.phoneNumber
      : owned.phone_number;
    const forceNewCode = Boolean(req.body?.forceNewCode);

    let phoneDigits = owned.phone_number;
    if (rawPhone) {
      const check = sanitizeInternationalPhone(rawPhone);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      phoneDigits = check.digits;
    } else if (linkMethod === 'pairing') {
      res.status(400).json({ error: 'يرجى إدخال رقم الهاتف مع مفتاح الدولة لاستخدام كود الربط' });
      return;
    }

    db.prepare(
      `UPDATE whatsapp_sessions
       SET link_method = ?, phone_number = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(linkMethod, phoneDigits, sessionId, req.user!.id);

    const hasCreds = hasEncryptedSessionCreds(req.user!.id, sessionId);
    const useExistingCreds = !forceNewCode && hasCreds;

    const startPromise = startWhatsAppLinkSession({
      sessionId,
      userId: req.user!.id,
      projectId: owned.project_id,
      method: linkMethod,
      phoneDigits,
      freshLink: !useExistingCreds,
      initialStatus: useExistingCreds ? 'reconnecting' : 'generating_code',
    });

    const quickResult = await Promise.race([
      startPromise,
      new Promise<null>((r) => setTimeout(() => r(null), 450)),
    ]);

    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown>;
    const serialized = serializeWhatsAppSession(row);

    const statusPayload = quickResult || {
      status: String(serialized.status || 'generating_code'),
      pairingCode: String(serialized.pairing_code || '') || undefined,
      qrDataUrl: String(serialized.qr_data_url || '') || undefined,
      statusMessage: String(serialized.status_message || ''),
    };

    res.status(statusPayload.status === 'error' ? 502 : 200).json({
      ...(statusPayload.status === 'error' ? { error: statusPayload.statusMessage || 'البوت غير متصل' } : {}),
      session: serialized,
      ...statusPayload,
    });
  });

  // Stop bot cleanly keeping encrypted creds ("إيقاف البوت")
  app.post('/api/whatsapp/bots/:id/stop', requireUser, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id);
    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    await stopWhatsAppBotSession(sessionId, req.user!.id);
    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown>;
    res.json({ ok: true, session: serializeWhatsAppSession(row) });
  });

  // Reconnect bot ("إعادة الاتصال")
  app.post('/api/whatsapp/bots/:id/reconnect', requireUser, whatsappLimiter, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id, user_id, project_id, phone_number, link_method FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id) as
      | { id: number; user_id: number; project_id: number; phone_number: string; link_method: 'pairing' | 'qr' }
      | undefined;

    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }

    const project = db
      .prepare('SELECT id, is_paid, status, is_active FROM projects WHERE id = ?')
      .get(owned.project_id) as { id: number; is_paid: number; status: string; is_active: number } | undefined;

    if (!project || project.status !== 'published' || Number(project.is_active) === 0) {
      await stopBotSessionsForProject(owned.project_id, 'تعذر إعادة الاتصال: المشروع غير منشور أو متوقف');
      const row = db
        .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
        .get(sessionId, req.user!.id) as Record<string, unknown>;
      res.status(200).json({
        status: 'disconnected',
        statusMessage: 'البوت غير متصل',
        session: serializeWhatsAppSession(row),
      });
      return;
    }

    if (!userHasProjectAccess(req.user!.id, project)) {
      res.status(403).json({ error: 'ليست لديك صلاحية تشغيل هذا البوت حالياً' });
      return;
    }

    const hasCreds = hasEncryptedSessionCreds(req.user!.id, sessionId);
    const startPromise = startWhatsAppLinkSession({
      sessionId,
      userId: req.user!.id,
      projectId: owned.project_id,
      method: owned.link_method === 'qr' ? 'qr' : 'pairing',
      phoneDigits: owned.phone_number,
      freshLink: !hasCreds,
      initialStatus: 'reconnecting',
    });

    const quickResult = await Promise.race([
      startPromise,
      new Promise<null>((r) => setTimeout(() => r(null), 450)),
    ]);

    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown>;
    const serialized = serializeWhatsAppSession(row);

    const statusPayload = quickResult || {
      status: String(serialized.status || 'reconnecting'),
      pairingCode: String(serialized.pairing_code || '') || undefined,
      qrDataUrl: String(serialized.qr_data_url || '') || undefined,
      statusMessage: String(serialized.status_message || ''),
    };

    res.status(statusPayload.status === 'error' ? 502 : 200).json({
      ...(statusPayload.status === 'error' ? { error: statusPayload.statusMessage || 'البوت غير متصل' } : {}),
      session: serialized,
      ...statusPayload,
    });
  });

  // Update bot auto-reply commands ("إدارة أوامر البوت")
  app.put('/api/whatsapp/bots/:id/commands', requireUser, (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id);
    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }

    if (!Array.isArray(req.body?.commands)) {
      res.status(400).json({ error: 'تنسيق قائمة الأوامر غير صالح' });
      return;
    }

    const clean = sanitizeBotCommands(req.body.commands);
    db.prepare(
      `UPDATE whatsapp_sessions SET commands_json = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`
    ).run(JSON.stringify(clean), sessionId, req.user!.id);

    appendSessionLog(sessionId, 'info', `تم تحديث أوامر البوت (${clean.length} أمر).`);

    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown>;
    res.json({ session: serializeWhatsAppSession(row) });
  });

  // View bot error & activity logs ("عرض سجلات الأخطاء")
  app.get('/api/whatsapp/bots/:id/logs', requireUser, (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    const serialized = serializeWhatsAppSession(row);
    res.json({ error_logs: serialized.error_logs });
  });

  // Delete bot & permanently wipe encrypted session data ("حذف الجلسة")
  app.delete('/api/whatsapp/bots/:id', requireUser, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id);
    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    await disconnectWhatsAppSession(sessionId, req.user!.id);
    db.prepare('DELETE FROM whatsapp_sessions WHERE id = ? AND user_id = ?').run(sessionId, req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/whatsapp/link', requireUser, whatsappLimiter, async (req: AuthedRequest, res) => {
    const projectId = Number(req.body?.projectId);
    const linkMethod = req.body?.linkMethod === 'qr' ? 'qr' : 'pairing';
    const rawPhone = String(req.body?.phoneNumber || '');

    const project = db
      .prepare("SELECT * FROM projects WHERE id = ? AND status = 'published'")
      .get(projectId) as { id: number; title: string; bot_name: string; is_paid: number; is_active?: number } | undefined;

    if (!project || project.is_active === 0) {
      res.status(404).json({ error: 'البوت غير متصل — المشروع غير منشور أو غير متاح حالياً' });
      return;
    }

    if (!userHasProjectAccess(req.user!.id, { id: project.id, is_paid: project.is_paid })) {
      res.status(403).json({ error: 'يجب شراء هذا البوت وتأكيد الدفع قبل ربطه بحساب واتساب' });
      return;
    }

    let phoneDigits = '';
    if (linkMethod === 'pairing' || rawPhone.trim()) {
      const check = sanitizeInternationalPhone(rawPhone);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      phoneDigits = check.digits;
    }

    const insert = db
      .prepare(
        `INSERT INTO whatsapp_sessions (user_id, project_id, phone_number, link_method, status, status_message, auth_dir, commands_json, error_logs_json)
         VALUES (?, ?, ?, ?, 'generating_code', 'جاري تشغيل كود البوت المنشور...', '', ?, '[]')`
      )
      .run(req.user!.id, project.id, phoneDigits, linkMethod, JSON.stringify(DEFAULT_BOT_COMMANDS));

    const sessionId = Number(insert.lastInsertRowid);
    const authRelDir = path.join(`user_${req.user!.id}`, `session_${sessionId}`);
    db.prepare('UPDATE whatsapp_sessions SET auth_dir = ? WHERE id = ?').run(authRelDir, sessionId);

    const result = await startWhatsAppLinkSession({
      sessionId,
      userId: req.user!.id,
      projectId: project.id,
      method: linkMethod,
      phoneDigits,
      freshLink: true,
      initialStatus: 'generating_code',
    });

    const row = db
      .prepare(`${WHATSAPP_SESSION_SELECT} WHERE ws.id = ? AND ws.user_id = ?`)
      .get(sessionId, req.user!.id) as Record<string, unknown>;

    res.status(result.status === 'error' ? 502 : 200).json({
      ...(result.status === 'error' ? { error: result.statusMessage || 'البوت غير متصل' } : {}),
      session: serializeWhatsAppSession(row),
      ...result,
    });
  });

  app.post('/api/whatsapp/sessions/:id/disconnect', requireUser, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id);
    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    await disconnectWhatsAppSession(sessionId, req.user!.id);
    res.json({ ok: true });
  });

  app.delete('/api/whatsapp/sessions/:id', requireUser, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const owned = db
      .prepare('SELECT id FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id);
    if (!owned) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    await disconnectWhatsAppSession(sessionId, req.user!.id);
    db.prepare('DELETE FROM whatsapp_sessions WHERE id = ? AND user_id = ?').run(sessionId, req.user!.id);
    res.json({ ok: true });
  });

  // =========================================================================
  // SECRET DEVELOPER PORTAL ROUTES (/api/dev/*)
  // Never linked in public UI; verified strictly on the server with RBAC
  // =========================================================================
  app.get('/api/dev/auth/status', (req, res) => {
    const envPasscode = process.env.DEVELOPER_PASSCODE?.trim();
    const superAdminRow = db
      .prepare("SELECT id, email FROM developers WHERE role = 'super_admin' LIMIT 1")
      .get() as { id: number; email: string } | undefined;
    const claimed = db.prepare('SELECT id, claimed_by_email FROM developer_credentials WHERE id = 1').get() as
      | { id: number; claimed_by_email: string }
      | undefined;
    const session = getDeveloperFromRequest(req);
    const mode = envPasscode ? 'env' : superAdminRow || claimed ? 'claimed' : 'unclaimed';
    const tfaEnabledRow = db.prepare("SELECT value FROM site_settings WHERE key = 'dev_2fa_enabled'").get() as
      | { value: string }
      | undefined;
    res.json({
      mode,
      authenticated: Boolean(session),
      actorEmail: session?.actorEmail || null,
      actorName: session?.actorName || null,
      role: session?.role || null,
      developerId: session?.developerId ?? null,
      twoFactorEnabled: tfaEnabledRow?.value === '1',
    });
  });

  app.post('/api/dev/auth/claim', devLoginLimiter, (req, res) => {
    const envPasscode = process.env.DEVELOPER_PASSCODE?.trim();
    if (envPasscode) {
      res.status(403).json({ error: 'كلمة مرور المطور معينة مسبقاً عبر متغيرات البيئة' });
      return;
    }
    const existingCred = db.prepare('SELECT id FROM developer_credentials WHERE id = 1').get();
    const existingSuper = db.prepare("SELECT id FROM developers WHERE role = 'super_admin' LIMIT 1").get();
    if (existingCred || existingSuper) {
      res.status(409).json({ error: 'تم إعداد حساب المطور الأساسي مسبقاً' });
      return;
    }
    const { name, email, passcode, confirmPasscode } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح للمطور الأساسي' });
      return;
    }
    if (passcode !== confirmPasscode) {
      res.status(400).json({ error: 'كلمتا المرور غير متطابقتين' });
      return;
    }
    const strength = validatePasswordStrength(String(passcode || ''));
    if (!strength.valid) {
      res.status(400).json({ error: strength.error });
      return;
    }

    const cleanEmail = normalizeEmail(email);
    const cleanName = typeof name === 'string' && name.trim().length >= 2 ? name.trim().slice(0, 80) : 'MOHAMMED EL ARABY';
    const passcodeHash = hashPassword(passcode);

    const insertCred = db
      .prepare('INSERT OR IGNORE INTO developer_credentials (id, passcode_hash, claimed_by_email) VALUES (1, ?, ?)')
      .run(passcodeHash, cleanEmail);

    if (insertCred.changes === 0) {
      res.status(409).json({ error: 'تم حجز صلاحية المطور الأساسي بالفعل' });
      return;
    }

    const insertDev = db
      .prepare(
        `INSERT INTO developers (name, email, password_hash, role, is_active)
         VALUES (?, ?, ?, 'super_admin', 1)`
      )
      .run(cleanName, cleanEmail, passcodeHash);
    const developerId = Number(insertDev.lastInsertRowid);

    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    db.prepare(
      `INSERT INTO developer_sessions (developer_id, token_hash, actor_email, actor_name, actor_role, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, 'super_admin', ?, ?, ?)`
    ).run(
      developerId,
      hashToken(rawToken),
      cleanEmail,
      cleanName,
      getClientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 200),
      expiresAt
    );

    setSessionCookie(res, req, DEV_COOKIE, rawToken, 12 * 60 * 60);
    logAudit(cleanEmail, 'DEVELOPER_CLAIMED_PORTAL', 'developer', String(developerId), 'Super Admin first-run setup', getClientIp(req), 'super_admin');
    res.status(201).json({
      authenticated: true,
      actorEmail: cleanEmail,
      actorName: cleanName,
      role: 'super_admin',
      developerId,
      token: rawToken,
    });
  });

  app.post('/api/dev/auth/login', devLoginLimiter, (req, res) => {
    const { email, passcode, totpCode } = req.body || {};
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني الخاص بحساب المطور' });
      return;
    }
    const cleanEmail = normalizeEmail(email);
    const inputPass = String(passcode || '');
    const envPasscode = process.env.DEVELOPER_PASSCODE?.trim();

    const devRow = db
      .prepare('SELECT id, name, email, password_hash, role, is_active FROM developers WHERE email = ?')
      .get(cleanEmail) as
      | { id: number; name: string; email: string; password_hash: string; role: string; is_active: number }
      | undefined;

    let authorized = false;
    let developerId: number | null = null;
    let actorName = 'MOHAMMED EL ARABY';
    let actorRole: DeveloperRole = 'admin';

    if (devRow) {
      if (devRow.is_active !== 1) {
        logAudit(cleanEmail, 'DEVELOPER_LOGIN_BLOCKED_INACTIVE', 'developer', String(devRow.id), 'Account disabled', getClientIp(req), devRow.role);
        res.status(403).json({ error: 'تم إيقاف هذا الحساب الإداري من قِبل المطور الأساسي' });
        return;
      }
      if (verifyPassword(inputPass, devRow.password_hash)) {
        authorized = true;
      } else if (devRow.role === 'super_admin' && envPasscode) {
        const a = crypto.createHash('sha256').update(inputPass).digest();
        const b = crypto.createHash('sha256').update(envPasscode).digest();
        authorized = crypto.timingSafeEqual(a, b);
      }
      developerId = devRow.id;
      actorName = devRow.name;
      actorRole = normalizeDeveloperRole(devRow.role);
    } else if (envPasscode) {
      const a = crypto.createHash('sha256').update(inputPass).digest();
      const b = crypto.createHash('sha256').update(envPasscode).digest();
      if (crypto.timingSafeEqual(a, b)) {
        authorized = true;
        actorRole = 'super_admin';
        const superExists = db.prepare("SELECT id FROM developers WHERE role = 'super_admin' LIMIT 1").get();
        if (!superExists) {
          const ins = db
            .prepare(
              `INSERT OR IGNORE INTO developers (name, email, password_hash, role, is_active)
               VALUES (?, ?, ?, 'super_admin', 1)`
            )
            .run('MOHAMMED EL ARABY', cleanEmail, hashPassword(inputPass));
          if (ins.changes > 0) {
            developerId = Number(ins.lastInsertRowid);
          } else {
            const fetched = db.prepare('SELECT id FROM developers WHERE email = ?').get(cleanEmail) as { id: number } | undefined;
            developerId = fetched?.id ?? null;
          }
        }
      }
    } else {
      const hasAnySuper = db.prepare("SELECT id FROM developers WHERE role = 'super_admin' LIMIT 1").get();
      const hasLegacy = db.prepare('SELECT id FROM developer_credentials WHERE id = 1').get();
      if (!hasAnySuper && !hasLegacy) {
        res.status(400).json({ error: 'لم يتم تعيين كلمة مرور المطور الأساسي بعد', mode: 'unclaimed' });
        return;
      }
    }

    if (!authorized) {
      logAudit(cleanEmail, 'DEVELOPER_LOGIN_FAILED', 'developer', developerId ? String(developerId) : 'unknown', 'Invalid credentials', getClientIp(req), actorRole);
      res.status(401).json({ error: 'بيانات دخول المطور غير صحيحة' });
      return;
    }

    const tfaEnabledRow = db.prepare("SELECT value FROM site_settings WHERE key = 'dev_2fa_enabled'").get() as
      | { value: string }
      | undefined;
    const tfaSecretRow = db.prepare("SELECT value FROM site_settings WHERE key = 'dev_2fa_secret_enc'").get() as
      | { value: string }
      | undefined;

    if (actorRole === 'super_admin' && tfaEnabledRow?.value === '1' && tfaSecretRow?.value) {
      const secret = decryptServerValue(tfaSecretRow.value);
      if (secret) {
        const cleanTotp = String(totpCode || '').trim();
        if (!cleanTotp) {
          res.status(403).json({
            requiresTwoFactor: true,
            error: 'التحقق الثنائي (2FA) مفعّل؛ يرجى إدخال الرمز المكون من 6 أرقام من تطبيق المصادقة',
          });
          return;
        }
        if (!verifyTotpCode(secret, cleanTotp)) {
          logAudit(cleanEmail, 'DEVELOPER_2FA_FAILED', 'developer', String(developerId || '1'), 'Invalid TOTP code', getClientIp(req), actorRole);
          res.status(401).json({
            requiresTwoFactor: true,
            error: 'رمز التحقق الثنائي (2FA) غير صحيح أو منتهي الصلاحية',
          });
          return;
        }
      }
    }

    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    db.prepare(
      `INSERT INTO developer_sessions (developer_id, token_hash, actor_email, actor_name, actor_role, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      developerId,
      hashToken(rawToken),
      cleanEmail,
      actorName,
      actorRole,
      getClientIp(req),
      String(req.headers['user-agent'] || '').slice(0, 200),
      expiresAt
    );

    setSessionCookie(res, req, DEV_COOKIE, rawToken, 12 * 60 * 60);
    logAudit(cleanEmail, 'DEVELOPER_LOGIN_SUCCESS', 'developer', String(developerId || 'env'), actorRole, getClientIp(req), actorRole);
    res.json({
      authenticated: true,
      actorEmail: cleanEmail,
      actorName,
      role: actorRole,
      developerId,
      token: rawToken,
    });
  });

  app.post('/api/dev/auth/2fa/setup', requireDeveloper, requireSuperAdmin, async (req: AuthedRequest, res) => {
    const secret = generateTotpSecret();
    const enc = encryptServerValue(secret);
    db.prepare(
      `INSERT INTO site_settings (key, value, is_secret, updated_at) VALUES ('dev_2fa_pending_secret_enc', ?, 1, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = 1, updated_at = datetime('now')`
    ).run(enc);

    const otpauthUrl = buildTotpOtpAuthUrl(secret, req.developerActor || 'developer@elaraby');
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 2 });
    res.json({ secret, otpauthUrl, qrDataUrl });
  });

  app.post('/api/dev/auth/2fa/enable', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const code = String(req.body?.code || '').trim();
    const pendingRow = db
      .prepare("SELECT value FROM site_settings WHERE key = 'dev_2fa_pending_secret_enc'")
      .get() as { value: string } | undefined;

    if (!pendingRow?.value) {
      res.status(400).json({ error: 'يرجى بدء إعداد التحقق الثنائي أولاً' });
      return;
    }
    const secret = decryptServerValue(pendingRow.value);
    if (!secret || !verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'رمز التحقق غير صحيح؛ تأكد من ضبط ساعة الجهاز ومحاولة إدخال الكود الحالي' });
      return;
    }

    const upsert = db.prepare(
      `INSERT INTO site_settings (key, value, is_secret, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = excluded.is_secret, updated_at = datetime('now')`
    );
    upsert.run('dev_2fa_secret_enc', encryptServerValue(secret), 1);
    upsert.run('dev_2fa_enabled', '1', 0);
    db.prepare("DELETE FROM site_settings WHERE key = 'dev_2fa_pending_secret_enc'").run();

    logAudit(req.developerActor!, 'DEVELOPER_2FA_ENABLED', 'security', '2fa', '', getClientIp(req), req.developerRole);
    res.json({ ok: true, twoFactorEnabled: true });
  });

  app.post('/api/dev/auth/2fa/disable', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const code = String(req.body?.code || '').trim();
    const activeRow = db
      .prepare("SELECT value FROM site_settings WHERE key = 'dev_2fa_secret_enc'")
      .get() as { value: string } | undefined;

    if (activeRow?.value) {
      const secret = decryptServerValue(activeRow.value);
      if (secret && !verifyTotpCode(secret, code)) {
        res.status(400).json({ error: 'يرجى إدخال رمز التحقق الحالي من التطبيق لتأكيد تعطيل 2FA' });
        return;
      }
    }

    db.prepare("DELETE FROM site_settings WHERE key IN ('dev_2fa_secret_enc', 'dev_2fa_pending_secret_enc')").run();
    db.prepare(
      `INSERT INTO site_settings (key, value, is_secret, updated_at) VALUES ('dev_2fa_enabled', '0', 0, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = '0', updated_at = datetime('now')`
    ).run();

    logAudit(req.developerActor!, 'DEVELOPER_2FA_DISABLED', 'security', '2fa', '', getClientIp(req), req.developerRole);
    res.json({ ok: true, twoFactorEnabled: false });
  });

  app.post('/api/dev/auth/logout', (req, res) => {
    const dev = getDeveloperFromRequest(req);
    if (dev) {
      db.prepare('DELETE FROM developer_sessions WHERE id = ?').run(dev.sessionId);
      logAudit(dev.actorEmail, 'DEVELOPER_LOGOUT', 'developer', String(dev.developerId || ''), '', getClientIp(req), dev.role);
    }
    clearSessionCookie(res, req, DEV_COOKIE);
    res.json({ ok: true });
  });

  // =========================================================================
  // SUPER ADMIN ONLY: DEVELOPERS & SUB-ADMINS MANAGEMENT (/api/dev/developers)
  // Sub-admins (role='admin') strictly receive 403 Forbidden
  // =========================================================================
  app.get('/api/dev/developers', requireDeveloper, requireSuperAdmin, (_req, res) => {
    const developers = db
      .prepare(
        'SELECT id, name, email, role, is_active, created_by_id, created_at, updated_at FROM developers ORDER BY id ASC'
      )
      .all();
    res.json({ developers });
  });

  app.post('/api/dev/developers', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const { name, email, password, role } = req.body || {};
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'يرجى إدخال اسم المطور (حرفان على الأقل)' });
      return;
    }
    if (typeof email !== 'string' || !isValidEmail(email)) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح' });
      return;
    }
    const cleanEmail = normalizeEmail(email);
    const strength = validatePasswordStrength(String(password || ''));
    if (!strength.valid) {
      res.status(400).json({ error: strength.error });
      return;
    }

    const existing = db.prepare('SELECT id FROM developers WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل مسبقاً لمطور آخر' });
      return;
    }

    const cleanRole = normalizeDeveloperRole(role);
    const passwordHash = hashPassword(String(password));
    const insert = db
      .prepare(
        `INSERT INTO developers (name, email, password_hash, role, is_active, created_by_id)
         VALUES (?, ?, ?, ?, 1, ?)`
      )
      .run(cleanName.slice(0, 80), cleanEmail, passwordHash, cleanRole, req.developerId ?? null);

    const devId = Number(insert.lastInsertRowid);
    const created = db
      .prepare(
        'SELECT id, name, email, role, is_active, created_by_id, created_at, updated_at FROM developers WHERE id = ?'
      )
      .get(devId);

    logAudit(
      req.developerActor!,
      'DEVELOPER_CREATED',
      'developer',
      String(devId),
      `${cleanName} (${cleanEmail}) · role=${cleanRole}`,
      getClientIp(req),
      req.developerRole
    );
    res.status(201).json({ developer: created });
  });

  app.patch('/api/dev/developers/:id', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const target = db
      .prepare('SELECT id, name, email, role, is_active FROM developers WHERE id = ?')
      .get(targetId) as { id: number; name: string; email: string; role: string; is_active: number } | undefined;

    if (!target) {
      res.status(404).json({ error: 'حساب المطور غير موجود' });
      return;
    }

    const activeSuperRow = db
      .prepare("SELECT COUNT(*) as c FROM developers WHERE role = 'super_admin' AND is_active = 1")
      .get() as { c: number };
    const targetRole = normalizeDeveloperRole(target.role);

    const b = req.body || {};
    if (b.is_active !== undefined && !b.is_active) {
      const check = canModifyDeveloperTarget({
        actorId: req.developerId ?? -1,
        actorRole: req.developerRole!,
        targetId,
        targetRole,
        activeSuperAdminCount: activeSuperRow.c,
        action: 'deactivate',
      });
      if (!check.allowed) {
        res.status(400).json({ error: check.reason });
        return;
      }
    }

    if (b.role !== undefined && normalizeDeveloperRole(b.role) !== 'super_admin' && targetRole === 'super_admin') {
      const check = canModifyDeveloperTarget({
        actorId: req.developerId ?? -1,
        actorRole: req.developerRole!,
        targetId,
        targetRole,
        activeSuperAdminCount: activeSuperRow.c,
        action: 'demote',
      });
      if (!check.allowed) {
        res.status(400).json({ error: check.reason });
        return;
      }
    }

    const nextName = b.name !== undefined ? String(b.name).trim().slice(0, 80) : target.name;
    const nextRole = b.role !== undefined ? normalizeDeveloperRole(b.role) : targetRole;
    const nextActive = b.is_active !== undefined ? (b.is_active ? 1 : 0) : target.is_active;

    if (typeof b.password === 'string' && b.password.length > 0) {
      const strength = validatePasswordStrength(b.password);
      if (!strength.valid) {
        res.status(400).json({ error: strength.error });
        return;
      }
      db.prepare(
        "UPDATE developers SET name = ?, role = ?, is_active = ?, password_hash = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(nextName, nextRole, nextActive, hashPassword(b.password), targetId);
    } else {
      db.prepare(
        "UPDATE developers SET name = ?, role = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(nextName, nextRole, nextActive, targetId);
    }

    if (nextActive === 0) {
      db.prepare('DELETE FROM developer_sessions WHERE developer_id = ?').run(targetId);
    }

    const updated = db
      .prepare(
        'SELECT id, name, email, role, is_active, created_by_id, created_at, updated_at FROM developers WHERE id = ?'
      )
      .get(targetId);
    logAudit(
      req.developerActor!,
      'DEVELOPER_UPDATED',
      'developer',
      String(targetId),
      `${target.email} -> role=${nextRole}, active=${nextActive}`,
      getClientIp(req),
      req.developerRole
    );
    res.json({ developer: updated });
  });

  app.delete('/api/dev/developers/:id', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const target = db
      .prepare('SELECT id, name, email, role FROM developers WHERE id = ?')
      .get(targetId) as { id: number; name: string; email: string; role: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'حساب المطور غير موجود' });
      return;
    }

    const activeSuperRow = db
      .prepare("SELECT COUNT(*) as c FROM developers WHERE role = 'super_admin' AND is_active = 1")
      .get() as { c: number };

    const check = canModifyDeveloperTarget({
      actorId: req.developerId ?? -1,
      actorRole: req.developerRole!,
      targetId,
      targetRole: normalizeDeveloperRole(target.role),
      activeSuperAdminCount: activeSuperRow.c,
      action: 'delete',
    });
    if (!check.allowed) {
      res.status(400).json({ error: check.reason });
      return;
    }

    db.prepare('DELETE FROM developer_sessions WHERE developer_id = ?').run(targetId);
    db.prepare('DELETE FROM developers WHERE id = ?').run(targetId);
    logAudit(
      req.developerActor!,
      'DEVELOPER_DELETED',
      'developer',
      String(targetId),
      `${target.name} (${target.email})`,
      getClientIp(req),
      req.developerRole
    );
    res.json({ ok: true });
  });

  app.get('/api/dev/overview', requireDeveloper, (req: AuthedRequest, res) => {
    const users = db
      .prepare('SELECT id, name, email, email_verified, role, is_active, created_at FROM users ORDER BY id DESC')
      .all() as Array<Record<string, unknown>>;

    const projects = db
      .prepare('SELECT * FROM projects ORDER BY id DESC')
      .all()
      .map((row) => serializeProject(row as Record<string, unknown>, true, true, true));

    const payments = db
      .prepare(
        `SELECT pay.*, u.name as user_name, u.email as user_email, p.title as project_title, pm.name as payment_method_name
         FROM payments pay
         JOIN users u ON u.id = pay.user_id
         JOIN projects p ON p.id = pay.project_id
         JOIN payment_methods pm ON pm.id = pay.payment_method_id
         ORDER BY pay.id DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const paymentMethods = db
      .prepare('SELECT * FROM payment_methods ORDER BY sort_order ASC, id ASC')
      .all() as Array<Record<string, unknown>>;

    const tickets = db
      .prepare(
        `SELECT t.*, u.name as user_name, u.email as user_email
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         ORDER BY t.updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const whatsappSessions = (
      db
        .prepare(
          `SELECT ws.id, ws.user_id, ws.project_id, ws.phone_number, ws.link_method, ws.status, ws.status_message,
                  ws.commands_json, ws.error_logs_json, ws.last_connected_at, ws.expires_at, ws.created_at, ws.updated_at,
                  u.name as user_name, u.email as user_email, p.title as project_title, p.bot_name
           FROM whatsapp_sessions ws
           JOIN users u ON u.id = ws.user_id
           JOIN projects p ON p.id = ws.project_id
           ORDER BY ws.updated_at DESC`
        )
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      ...serializeWhatsAppSession(row),
      pairing_code: '',
      qr_data_url: '',
      user_id: Number(row.user_id),
      user_name: String(row.user_name || ''),
      user_email: String(row.user_email || ''),
    }));

    const posts = db
      .prepare('SELECT * FROM posts ORDER BY id DESC')
      .all()
      .map((r) => serializePost(r as Record<string, unknown>));

    const services = db
      .prepare('SELECT * FROM services ORDER BY sort_order ASC, id DESC')
      .all()
      .map((r) => serializeService(r as Record<string, unknown>));

    const auditLogs = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150')
      .all() as Array<Record<string, unknown>>;

    const settingsRows = db
      .prepare('SELECT key, value, is_secret FROM site_settings')
      .all() as Array<{ key: string; value: string; is_secret: number }>;

    const settings: Record<string, string> = {};
    for (const s of settingsRows) {
      if (!s.is_secret) settings[s.key] = s.value;
    }

    const recentActivities: Array<{ id: string; type: string; title: string; details: string; created_at: string }> = [];
    for (const p of payments.filter((x) => x.status === 'pending').slice(0, 4)) {
      recentActivities.push({
        id: `pay-${p.id}`,
        type: 'payment',
        title: `طلب شراء جديد: ${p.project_title}`,
        details: `من ${p.user_name} (${formatPriceLabel(true, Number(p.amount || 0), String(p.currency || 'EGP'))})`,
        created_at: String(p.created_at || ''),
      });
    }
    for (const t of tickets.filter((x) => x.status === 'new').slice(0, 4)) {
      recentActivities.push({
        id: `ticket-${t.id}`,
        type: 'ticket',
        title: `تذكرة دعم جديدة: ${t.subject}`,
        details: `المرسل: ${t.user_name} · ${t.category}`,
        created_at: String(t.created_at || ''),
      });
    }
    for (const u of users.slice(0, 3)) {
      recentActivities.push({
        id: `user-${u.id}`,
        type: 'user',
        title: `تسجيل مستخدم: ${u.name}`,
        details: String(u.email || ''),
        created_at: String(u.created_at || ''),
      });
    }
    recentActivities.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

    const mailCfg = getMailConfig();
    const revenueRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE status = 'approved'")
      .get() as { total: number };

    const isSuperAdmin = req.developerRole === 'super_admin';
    const developers = isSuperAdmin
      ? db
          .prepare(
            'SELECT id, name, email, role, is_active, created_by_id, created_at, updated_at FROM developers ORDER BY id ASC'
          )
          .all()
      : undefined;

    res.json({
      developerProfile: {
        id: req.developerId ?? null,
        name: req.developerName || 'MOHAMMED EL ARABY',
        email: req.developerActor || '',
        role: req.developerRole || 'admin',
      },
      stats: {
        totalUsers: users.length,
        totalProjects: projects.length,
        publishedProjects: projects.filter((p) => p.status === 'published').length,
        totalBotsCount: whatsappSessions.length,
        approvedSalesCount: payments.filter((p: Record<string, unknown>) => p.status === 'approved').length,
        totalPaymentsCount: payments.length,
        pendingPaymentsCount: payments.filter((p: Record<string, unknown>) => p.status === 'pending').length,
        totalRevenue: revenueRow.total,
        newTicketsCount: tickets.filter((t: Record<string, unknown>) => t.status === 'new').length,
        openTicketsCount: tickets.filter((t: Record<string, unknown>) => t.status !== 'closed').length,
        connectedBotsCount: whatsappSessions.filter((w) => w.status === 'connected').length,
      },
      twoFactorEnabled: settings.dev_2fa_enabled === '1',
      recentActivities: recentActivities.slice(0, 10),
      ...(developers ? { developers } : {}),
      users,
      projects,
      posts,
      services,
      payments,
      paymentMethods,
      tickets,
      whatsappSessions,
      auditLogs,
      settings,
      emailStatus: {
        configured: isEmailServiceConfigured(),
        source: mailCfg.source,
        serviceId: mailCfg.serviceId,
        templateId: mailCfg.templateId,
        senderName: mailCfg.senderName,
      },
    });
  });

  // Developer Project & Post Media Upload
  app.post(
    '/api/dev/projects/upload-media',
    requireDeveloper,
    (req: AuthedRequest, res, next) => {
      const kind = req.query.kind === 'video' ? 'video' : req.query.kind === 'post' ? 'post' : 'cover';
      const middleware =
        kind === 'video'
          ? uploadProjectVideo.single('file')
          : kind === 'post'
            ? uploadPostImage.single('file')
            : uploadProjectCover.single('file');
      middleware(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'فشل رفع الملف' });
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'لم يتم إرفاق ملف' });
        return;
      }
      const folder = req.query.kind === 'video' ? 'videos' : req.query.kind === 'post' ? 'posts' : 'covers';
      res.json({ url: `/api/public-media/${folder}/${path.basename(req.file.filename)}` });
    }
  );

  // Posts CRUD (Developer Portal)
  app.post('/api/dev/posts', requireDeveloper, (req: AuthedRequest, res) => {
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const imageUrl = String(req.body?.image_url || '').trim();
    const isPublished = req.body?.is_published === undefined ? 1 : req.body.is_published ? 1 : 0;

    if (title.length < 3 || description.length < 5) {
      res.status(400).json({ error: 'يرجى كتابة عنوان ووصف واضحين للبوست' });
      return;
    }

    const insert = db
      .prepare('INSERT INTO posts (title, description, image_url, is_published) VALUES (?, ?, ?, ?)')
      .run(title.slice(0, 200), description.slice(0, 4000), imageUrl, isPublished);

    const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(insert.lastInsertRowid) as Record<string, unknown>;
    logAudit(req.developerActor!, 'POST_CREATED', 'post', String(insert.lastInsertRowid), title, getClientIp(req));
    res.status(201).json({ post: serializePost(row) });
  });

  app.patch('/api/dev/posts/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const postId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'البوست غير موجود' });
      return;
    }
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : String(existing.title);
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : String(existing.description);
    const imageUrl = req.body?.image_url !== undefined ? String(req.body.image_url).trim() : String(existing.image_url);
    const isPublished = req.body?.is_published !== undefined ? (req.body.is_published ? 1 : 0) : Number(existing.is_published);

    db.prepare(
      "UPDATE posts SET title = ?, description = ?, image_url = ?, is_published = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(title, description, imageUrl, isPublished, postId);

    const updated = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId) as Record<string, unknown>;
    logAudit(req.developerActor!, 'POST_UPDATED', 'post', String(postId), title, getClientIp(req));
    res.json({ post: serializePost(updated) });
  });

  app.delete('/api/dev/posts/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const postId = Number(req.params.id);
    const existing = db.prepare('SELECT title FROM posts WHERE id = ?').get(postId) as { title: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'البوست غير موجود' });
      return;
    }
    db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
    logAudit(req.developerActor!, 'POST_DELETED', 'post', String(postId), existing.title, getClientIp(req));
    res.json({ ok: true });
  });

  // Services CRUD (Developer Portal)
  app.post('/api/dev/services', requireDeveloper, (req: AuthedRequest, res) => {
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const category = String(req.body?.category || 'بوتات واتساب').trim();
    const priceLabel = String(req.body?.price_label || 'حسب الطلب').trim();
    const isVisible = req.body?.is_visible === undefined ? 1 : req.body.is_visible ? 1 : 0;

    if (title.length < 3 || description.length < 5) {
      res.status(400).json({ error: 'يرجى إدخال عنوان ووصف الخدمة' });
      return;
    }

    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM services').get() as { m: number };
    const insert = db
      .prepare(
        'INSERT INTO services (title, description, category, price_label, is_visible, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(title.slice(0, 200), description.slice(0, 2000), category.slice(0, 80), priceLabel.slice(0, 80), isVisible, maxSort.m + 1);

    const row = db.prepare('SELECT * FROM services WHERE id = ?').get(insert.lastInsertRowid) as Record<string, unknown>;
    logAudit(req.developerActor!, 'SERVICE_CREATED', 'service', String(insert.lastInsertRowid), title, getClientIp(req));
    res.status(201).json({ service: serializeService(row) });
  });

  app.patch('/api/dev/services/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const serviceId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'الخدمة غير موجودة' });
      return;
    }
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : String(existing.title);
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : String(existing.description);
    const category = req.body?.category !== undefined ? String(req.body.category).trim() : String(existing.category);
    const priceLabel = req.body?.price_label !== undefined ? String(req.body.price_label).trim() : String(existing.price_label);
    const isVisible = req.body?.is_visible !== undefined ? (req.body.is_visible ? 1 : 0) : Number(existing.is_visible);

    db.prepare(
      "UPDATE services SET title = ?, description = ?, category = ?, price_label = ?, is_visible = ?, updated_at = datetime('now') WHERE id = ?"
    ).run(title, description, category, priceLabel, isVisible, serviceId);

    const updated = db.prepare('SELECT * FROM services WHERE id = ?').get(serviceId) as Record<string, unknown>;
    logAudit(req.developerActor!, 'SERVICE_UPDATED', 'service', String(serviceId), `${title} (${isVisible ? 'visible' : 'hidden'})`, getClientIp(req));
    res.json({ service: serializeService(updated) });
  });

  app.delete('/api/dev/services/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const serviceId = Number(req.params.id);
    const existing = db.prepare('SELECT title FROM services WHERE id = ?').get(serviceId) as { title: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'الخدمة غير موجودة' });
      return;
    }
    db.prepare('DELETE FROM services WHERE id = ?').run(serviceId);
    logAudit(req.developerActor!, 'SERVICE_DELETED', 'service', String(serviceId), existing.title, getClientIp(req));
    res.json({ ok: true });
  });

  app.post('/api/dev/projects', requireDeveloper, async (req: AuthedRequest, res) => {
    const {
      title,
      bot_name,
      category,
      description,
      features,
      usage_guide,
      commands_guide,
      bot_code,
      video_url,
      cover_image,
      is_paid,
      price,
      currency,
      status,
      is_active,
    } = req.body || {};

    if (!title || !bot_name || !category || !description) {
      res.status(400).json({ error: 'يرجى استكمال اسم المشروع واسم البوت والتصنيف والوصف' });
      return;
    }

    const baseSlug =
      String(bot_name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `project-${Date.now()}`;
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    const workspaceDir = slug;
    const fullWsDir = path.join(WORKSPACES_DIR, workspaceDir);
    fs.mkdirSync(fullWsDir, { recursive: true });

    const cleanBotCode = typeof bot_code === 'string' ? bot_code : '';

    // Starter files + project-isolated config.js inside new workspace
    fs.writeFileSync(
      path.join(fullWsDir, 'package.json'),
      JSON.stringify(
        {
          name: slug,
          version: '1.0.0',
          main: cleanBotCode.trim() ? 'whatsapp.js' : 'index.js',
        },
        null,
        2
      ),
      'utf8'
    );
    fs.writeFileSync(
      path.join(fullWsDir, 'config.js'),
      [
        "const fs = require('fs');",
        "const path = require('path');",
        "const pino = require('pino');",
        '',
        "const MEDIA_DIR = path.join(__dirname, 'media');",
        "const SESSIONS_DIR = process.env.WA_SESSIONS_DIR || process.env.SESSIONS_DIR || path.join(__dirname, 'sessions');",
        'if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });',
        'if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });',
        '',
        'module.exports = {',
        "  logger: pino({ level: 'silent' }),",
        '  MEDIA_DIR, SESSIONS_DIR, sessions: new Map(), botContexts: new Map(),',
        '  chatLogs: new Map(), statusLogs: new Map(),',
        '  logMessage: () => {}, updateUser: () => {},',
        '  getDB: () => ({}), getUser: () => ({}), askGPT: async () => "الذكاء الاصطناعي غير متاح حالياً.",',
        '};',
        '',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(fullWsDir, 'index.js'),
      `// ${String(bot_name)}\nconsole.log('تم تشغيل ${String(bot_name)} بنجاح.');\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(fullWsDir, 'main.py'),
      `# ${String(bot_name)}\nprint("تم تشغيل ${String(bot_name)} بنجاح عبر Python 3")\n`,
      'utf8'
    );
    if (cleanBotCode.trim()) {
      fs.writeFileSync(path.join(fullWsDir, 'whatsapp.js'), cleanBotCode, 'utf8');
    }

    const cleanStatus = status === 'published' ? 'published' : status === 'hidden' ? 'hidden' : 'draft';
    const activeFlag = is_active === undefined ? 1 : is_active ? 1 : 0;
    const paidFlag = is_paid ? 1 : 0;
    const numericPrice = paidFlag ? Math.max(0, Number(price || 0)) : 0;
    const featArray = Array.isArray(features)
      ? features.map((f) => String(f).trim()).filter(Boolean)
      : String(features || '')
          .split('\n')
          .map((f) => f.trim())
          .filter(Boolean);

    const insert = db
      .prepare(
        `INSERT INTO projects (
          slug, title, bot_name, category, description, features_json,
          usage_guide, commands_guide, bot_code, video_url, cover_image, is_paid, price, currency, status, is_active, workspace_dir
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        slug,
        String(title).trim(),
        String(bot_name).trim(),
        String(category).trim(),
        String(description).trim(),
        JSON.stringify(featArray),
        String(usage_guide || '').trim(),
        String(commands_guide || '').trim(),
        cleanBotCode,
        String(video_url || '').trim(),
        String(cover_image || '/src/assets/images/project_whatsapp_commerce_1796327351849.jpg').trim(),
        paidFlag,
        numericPrice,
        String(currency || 'EGP'),
        cleanStatus,
        activeFlag,
        workspaceDir
      );

    const projectId = Number(insert.lastInsertRowid);
    ensureWorkspaceWritableBySandbox(fullWsDir);
    syncWorkspaceFilesToDb(projectId, workspaceDir);
    if (cleanStatus === 'published' && activeFlag === 1) {
      publishProjectRelease(projectId, workspaceDir);
    }
    logAudit(req.developerActor!, 'PROJECT_CREATED', 'project', String(projectId), `${title} (${cleanStatus})`, getClientIp(req));

    if (cleanStatus === 'published') {
      const verifiedUsers = db.prepare('SELECT id, name, email FROM users WHERE email_verified = 1').all() as Array<{
        id: number;
        name: string;
        email: string;
      }>;
      for (const u of verifiedUsers) {
        createNotification(u.id, 'مشروع جديد متاح الآن', `تم نشر مشروع "${String(title).trim()}" على المنصة.`, 'info', `/project/${projectId}`);
      }
    }

    const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as Record<string, unknown>;
    res.status(201).json({ project: serializeProject(row, true, true, true) });
  });

  app.patch('/api/dev/projects/:id', requireDeveloper, async (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }

    const b = req.body || {};
    const title = b.title !== undefined ? String(b.title).trim() : String(existing.title);
    const bot_name = b.bot_name !== undefined ? String(b.bot_name).trim() : String(existing.bot_name);
    const category = b.category !== undefined ? String(b.category).trim() : String(existing.category);
    const description = b.description !== undefined ? String(b.description).trim() : String(existing.description);
    const usage_guide = b.usage_guide !== undefined ? String(b.usage_guide).trim() : String(existing.usage_guide);
    const commands_guide = b.commands_guide !== undefined ? String(b.commands_guide).trim() : String(existing.commands_guide || '');
    const bot_code = b.bot_code !== undefined ? String(b.bot_code) : String(existing.bot_code || '');
    const video_url = b.video_url !== undefined ? String(b.video_url).trim() : String(existing.video_url);
    const cover_image = b.cover_image !== undefined ? String(b.cover_image).trim() : String(existing.cover_image);
    const is_paid = b.is_paid !== undefined ? (b.is_paid ? 1 : 0) : Number(existing.is_paid);
    const price = is_paid ? Number(b.price !== undefined ? b.price : existing.price) : 0;
    const currency = b.currency !== undefined ? String(b.currency) : String(existing.currency);
    const status = b.status !== undefined ? String(b.status) : String(existing.status);
    const is_active = b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(existing.is_active ?? 1);
    const features_json =
      b.features !== undefined
        ? JSON.stringify(
            Array.isArray(b.features)
              ? b.features
              : String(b.features)
                  .split('\n')
                  .map((x) => x.trim())
                  .filter(Boolean)
          )
        : String(existing.features_json);

    db.prepare(
      `UPDATE projects SET
        title = ?, bot_name = ?, category = ?, description = ?, features_json = ?,
        usage_guide = ?, commands_guide = ?, bot_code = ?, video_url = ?, cover_image = ?, is_paid = ?, price = ?,
        currency = ?, status = ?, is_active = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      title,
      bot_name,
      category,
      description,
      features_json,
      usage_guide,
      commands_guide,
      bot_code,
      video_url,
      cover_image,
      is_paid,
      price,
      currency,
      status,
      is_active,
      projectId
    );

    const wsDirName = String(existing.workspace_dir || '');
    if (wsDirName) {
      const fullWs = path.resolve(WORKSPACES_DIR, wsDirName);
      if (fullWs.startsWith(WORKSPACES_DIR + path.sep)) {
        fs.mkdirSync(fullWs, { recursive: true });
        if (b.bot_code !== undefined && bot_code.trim()) {
          fs.writeFileSync(path.join(fullWs, 'whatsapp.js'), bot_code, 'utf8');
        }
        ensureWorkspaceWritableBySandbox(fullWs);
      }
      syncWorkspaceFilesToDb(projectId, wsDirName);
      if (status === 'published' && is_active) {
        publishProjectRelease(projectId, wsDirName);
      }
    }

    if (status !== 'published' || !is_active) {
      await stopBotSessionsForProject(projectId, 'تم إيقاف البوت لإلغاء نشر المشروع أو تعطيله');
      removePublishedProjectRelease(projectId);
    }

    if (existing.status !== 'published' && status === 'published') {
      const verifiedUsers = db.prepare('SELECT id FROM users WHERE email_verified = 1').all() as Array<{ id: number }>;
      for (const u of verifiedUsers) {
        createNotification(u.id, 'مشروع جديد متاح الآن', `تم نشر مشروع "${title}" على المنصة.`, 'info', `/project/${projectId}`);
      }
    }

    logAudit(req.developerActor!, 'PROJECT_UPDATED', 'project', String(projectId), `${title} (${status})`, getClientIp(req));
    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as Record<string, unknown>;
    res.json({ project: serializeProject(updated, true, true, true) });
  });

  app.delete('/api/dev/projects/:id', requireDeveloper, async (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const existing = db.prepare('SELECT id, title, workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { id: number; title: string; workspace_dir: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    await stopBotSessionsForProject(projectId, 'تم حذف المشروع');
    stopProjectProcess(projectId);
    removePublishedProjectRelease(projectId);
    const wsPath = path.resolve(WORKSPACES_DIR, existing.workspace_dir);
    if (wsPath.startsWith(WORKSPACES_DIR + path.sep) && fs.existsSync(wsPath)) {
      fs.rmSync(wsPath, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
    logAudit(req.developerActor!, 'PROJECT_DELETED', 'project', String(projectId), existing.title, getClientIp(req));
    res.json({ ok: true });
  });

  // Developer IDE File Manager & Termux Sandbox Execution
  app.get('/api/dev/projects/:id/files', requireDeveloper, (req, res) => {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT id, workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { id: number; workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({ files });
  });

  app.get('/api/dev/projects/:id/file', requireDeveloper, (req, res) => {
    const projectId = Number(req.params.id);
    const rel = String(req.query.path || '');
    const check = sanitizeRelativeWorkspacePath(rel);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const wsRoot = path.resolve(WORKSPACES_DIR, project.workspace_dir);
    const target = resolveSafeWorkspacePath(wsRoot, check.normalized);
    if (!target || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.status(404).json({ error: 'الملف غير موجود' });
      return;
    }
    const content = fs.readFileSync(target, 'utf8');
    res.json({ path: check.normalized, content });
  });

  app.put('/api/dev/projects/:id/file', requireDeveloper, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const rel = String(req.body?.path || '');
    const content = String(req.body?.content ?? '');
    const check = sanitizeRelativeWorkspacePath(rel);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const wsRoot = path.resolve(WORKSPACES_DIR, project.workspace_dir);
    const target = resolveSafeWorkspacePath(wsRoot, check.normalized);
    if (!target) {
      res.status(400).json({ error: 'مسار الملف غير صالح' });
      return;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
    if (check.normalized === 'whatsapp.js' || check.normalized === 'bot.js' || check.normalized === 'whatsapp.py') {
      db.prepare("UPDATE projects SET bot_code = ?, updated_at = datetime('now') WHERE id = ?").run(content, projectId);
    }
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({ ok: true, files });
  });

  app.post('/api/dev/projects/:id/folder', requireDeveloper, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const rel = String(req.body?.path || '');
    const check = sanitizeRelativeWorkspacePath(rel);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const wsRoot = path.resolve(WORKSPACES_DIR, project.workspace_dir);
    const target = resolveSafeWorkspacePath(wsRoot, check.normalized);
    if (!target) {
      res.status(400).json({ error: 'مسار المجلد غير صالح' });
      return;
    }
    fs.mkdirSync(target, { recursive: true });
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({ ok: true, files });
  });

  app.post(
    '/api/dev/projects/:id/upload-files',
    requireDeveloper,
    uploadWorkspaceFiles.array('files', 25),
    (req: AuthedRequest, res) => {
      const projectId = Number(req.params.id);
      const targetFolder = String(req.body?.folder || '').trim();
      const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
        | { workspace_dir: string }
        | undefined;
      if (!project) {
        res.status(404).json({ error: 'المشروع غير موجود' });
        return;
      }
      const wsRoot = path.resolve(WORKSPACES_DIR, project.workspace_dir);
      const uploaded = (req.files as Express.Multer.File[]) || [];
      for (const file of uploaded) {
        const combined = targetFolder ? `${targetFolder}/${path.basename(file.originalname)}` : path.basename(file.originalname);
        const check = sanitizeRelativeWorkspacePath(combined);
        if (!check.valid) continue;
        const target = resolveSafeWorkspacePath(wsRoot, check.normalized);
        if (!target) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.buffer);
      }
      ensureWorkspaceWritableBySandbox(wsRoot);
      syncWorkspaceFilesToDb(projectId, project.workspace_dir);
      const files = db
        .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
        .all(projectId);
      res.json({ ok: true, files });
    }
  );

  app.delete('/api/dev/projects/:id/file', requireDeveloper, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const rel = String(req.query.path || '');
    const check = sanitizeRelativeWorkspacePath(rel);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const wsRoot = path.resolve(WORKSPACES_DIR, project.workspace_dir);
    const target = resolveSafeWorkspacePath(wsRoot, check.normalized);
    if (!target || target === wsRoot) {
      res.status(400).json({ error: 'مسار غير صالح للحذف' });
      return;
    }
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({ ok: true, files });
  });

  app.get('/api/dev/projects/:id/runtime', requireDeveloper, (req, res) => {
    const projectId = Number(req.params.id);
    res.json({ runtime: getProjectRuntimeStatus(projectId) });
  });

  app.post('/api/dev/projects/:id/runtime/start', requireDeveloper, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT workspace_dir, title FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string; title: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    try {
      const runtime = startProjectProcess(projectId, project.workspace_dir);
      logAudit(req.developerActor!, 'PROJECT_RUNTIME_START', 'project', String(projectId), project.title, getClientIp(req));
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر بدء التشغيل' });
    }
  });

  app.post('/api/dev/projects/:id/runtime/stop', requireDeveloper, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const runtime = stopProjectProcess(projectId);
    logAudit(req.developerActor!, 'PROJECT_RUNTIME_STOP', 'project', String(projectId), '', getClientIp(req));
    res.json({ runtime });
  });

  app.post('/api/dev/projects/:id/runtime/restart', requireDeveloper, (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    try {
      stopProjectProcess(projectId);
      const runtime = startProjectProcess(projectId, project.workspace_dir);
      res.json({ runtime });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إعادة التشغيل' });
    }
  });

  app.post('/api/dev/projects/:id/termux', requireDeveloper, async (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const command = String(req.body?.command || '');
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const result = await executeSafeTermuxCommand(projectId, project.workspace_dir, command);
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({
      ...result,
      runtime: getProjectRuntimeStatus(projectId),
      files,
    });
  });

  app.post('/api/dev/projects/:id/run-file', requireDeveloper, async (req: AuthedRequest, res) => {
    const projectId = Number(req.params.id);
    const rel = String(req.body?.path || '');
    const check = sanitizeRelativeWorkspacePath(rel);
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    const result = await runWorkspaceFile(projectId, project.workspace_dir, check.normalized);
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({
      ...result,
      runtime: getProjectRuntimeStatus(projectId),
      files,
    });
  });

  // Termux Interactive WebSocket PTY API (Developer-only)
  app.post('/api/dev/terminal/ws-ticket', requireDeveloper, (req: AuthedRequest, res) => {
    const ticket = issueTermuxWsTicket(req.developerActor || 'developer');
    res.json(ticket);
  });

  app.get('/api/dev/terminal/sessions', requireDeveloper, (_req, res) => {
    res.json({ sessions: listTermuxSessions() });
  });

  app.delete('/api/dev/terminal/sessions/:sessionId', requireDeveloper, (req: AuthedRequest, res) => {
    const sessionId = String(req.params.sessionId || '');
    const killed = killTermuxSession(sessionId);
    logAudit(req.developerActor!, 'TERMUX_SESSION_KILLED', 'terminal', sessionId, String(killed), getClientIp(req));
    res.json({ ok: killed, sessions: listTermuxSessions() });
  });

  app.post('/api/dev/projects/:id/sync-files', requireDeveloper, (req, res) => {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT workspace_dir FROM projects WHERE id = ?').get(projectId) as
      | { workspace_dir: string }
      | undefined;
    if (!project) {
      res.status(404).json({ error: 'المشروع غير موجود' });
      return;
    }
    syncWorkspaceFilesToDb(projectId, project.workspace_dir);
    const files = db
      .prepare('SELECT id, file_path, is_directory, size_bytes, updated_at FROM project_files WHERE project_id = ? ORDER BY is_directory DESC, file_path ASC')
      .all(projectId);
    res.json({ ok: true, files });
  });

  // Developer WhatsApp Bots Operational Controls
  app.post('/api/dev/whatsapp/:id/start', requireDeveloper, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const row = db
      .prepare('SELECT id, user_id, project_id, phone_number, link_method FROM whatsapp_sessions WHERE id = ?')
      .get(sessionId) as
      | { id: number; user_id: number; project_id: number; phone_number: string; link_method: 'pairing' | 'qr' }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    const hasCreds = hasEncryptedSessionCreds(row.user_id, sessionId);
    const result = await startWhatsAppLinkSession({
      sessionId,
      userId: row.user_id,
      projectId: row.project_id,
      method: row.link_method === 'qr' ? 'qr' : 'pairing',
      phoneDigits: row.phone_number,
      freshLink: !hasCreds,
      initialStatus: hasCreds ? 'reconnecting' : 'generating_code',
    });
    logAudit(req.developerActor!, 'DEV_WA_START', 'whatsapp', String(sessionId), result.status, getClientIp(req));
    res.json({ ok: true, status: result.status, statusMessage: result.statusMessage });
  });

  app.post('/api/dev/whatsapp/:id/stop', requireDeveloper, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const row = db.prepare('SELECT id, user_id FROM whatsapp_sessions WHERE id = ?').get(sessionId) as
      | { id: number; user_id: number }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    await stopWhatsAppBotSession(sessionId, row.user_id);
    logAudit(req.developerActor!, 'DEV_WA_STOP', 'whatsapp', String(sessionId), '', getClientIp(req));
    res.json({ ok: true });
  });

  app.post('/api/dev/whatsapp/:id/reconnect', requireDeveloper, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const row = db
      .prepare('SELECT id, user_id, project_id, phone_number, link_method FROM whatsapp_sessions WHERE id = ?')
      .get(sessionId) as
      | { id: number; user_id: number; project_id: number; phone_number: string; link_method: 'pairing' | 'qr' }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    const hasCreds = hasEncryptedSessionCreds(row.user_id, sessionId);
    const result = await startWhatsAppLinkSession({
      sessionId,
      userId: row.user_id,
      projectId: row.project_id,
      method: row.link_method === 'qr' ? 'qr' : 'pairing',
      phoneDigits: row.phone_number,
      freshLink: !hasCreds,
      initialStatus: 'reconnecting',
    });
    logAudit(req.developerActor!, 'DEV_WA_RECONNECT', 'whatsapp', String(sessionId), result.status, getClientIp(req));
    res.json({ ok: true, status: result.status, statusMessage: result.statusMessage });
  });

  app.put('/api/dev/whatsapp/:id/commands', requireDeveloper, (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const row = db.prepare('SELECT id FROM whatsapp_sessions WHERE id = ?').get(sessionId);
    if (!row) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    if (!Array.isArray(req.body?.commands)) {
      res.status(400).json({ error: 'تنسيق الأوامر غير صالح' });
      return;
    }
    const clean = sanitizeBotCommands(req.body.commands);
    db.prepare("UPDATE whatsapp_sessions SET commands_json = ?, updated_at = datetime('now') WHERE id = ?").run(
      JSON.stringify(clean),
      sessionId
    );
    appendSessionLog(sessionId, 'info', `تم تحديث أوامر البوت من لوحة المطور (${clean.length} أمر).`);
    logAudit(req.developerActor!, 'DEV_WA_COMMANDS_UPDATED', 'whatsapp', String(sessionId), `${clean.length} commands`, getClientIp(req));
    res.json({ ok: true, commands: clean });
  });

  app.delete('/api/dev/whatsapp/:id', requireDeveloper, async (req: AuthedRequest, res) => {
    const sessionId = Number(req.params.id);
    const row = db.prepare('SELECT id, user_id FROM whatsapp_sessions WHERE id = ?').get(sessionId) as
      | { id: number; user_id: number }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'الجلسة غير موجودة' });
      return;
    }
    await disconnectWhatsAppSession(sessionId, row.user_id);
    db.prepare('DELETE FROM whatsapp_sessions WHERE id = ?').run(sessionId);
    logAudit(req.developerActor!, 'DEV_WA_SESSION_DELETED', 'whatsapp', String(sessionId), '', getClientIp(req));
    res.json({ ok: true });
  });

  // Developer Payments & Payment Methods
  app.post('/api/dev/payments/:id/review', requireDeveloper, async (req: AuthedRequest, res) => {
    const paymentId = Number(req.params.id);
    const decision = req.body?.decision === 'approved' ? 'approved' : req.body?.decision === 'rejected' ? 'rejected' : null;
    const adminNote = String(req.body?.adminNote || '').trim().slice(0, 500);
    if (!decision) {
      res.status(400).json({ error: 'قرار المراجعة غير صالح' });
      return;
    }

    const payment = db
      .prepare(
        `SELECT pay.*, u.name as user_name, u.email as user_email, p.title as project_title
         FROM payments pay
         JOIN users u ON u.id = pay.user_id
         JOIN projects p ON p.id = pay.project_id
         WHERE pay.id = ?`
      )
      .get(paymentId) as
      | {
          id: number;
          user_id: number;
          project_id: number;
          amount: number;
          currency: string;
          status: string;
          user_name: string;
          user_email: string;
          project_title: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'طلب الدفع غير موجود' });
      return;
    }

    db.prepare(
      "UPDATE payments SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
    ).run(decision, adminNote, req.developerActor!, paymentId);

    let emailDispatch;
    if (decision === 'approved') {
      db.prepare(
        "INSERT OR IGNORE INTO user_projects (user_id, project_id, access_type, payment_id) VALUES (?, ?, 'purchased', ?)"
      ).run(payment.user_id, payment.project_id, paymentId);

      createNotification(
        payment.user_id,
        'تم قبول الدفع وإتاحة المشروع',
        `تم قبول طلب الدفع لمشروع "${payment.project_title}". يمكنك تنزيله واستخدامه الآن.`,
        'success',
        `/project/${payment.project_id}`
      );
      emailDispatch = buildPaymentApprovedEmailPayload(
        payment.user_email,
        payment.user_name,
        payment.project_title,
        formatPriceLabel(true, payment.amount, payment.currency)
      );
    } else {
      createNotification(
        payment.user_id,
        'تم رفض طلب الدفع',
        `لم يتم اعتماد إثبات الدفع لمشروع "${payment.project_title}". ${adminNote ? `السبب: ${adminNote}` : ''}`,
        'warning',
        '/dashboard'
      );
      emailDispatch = buildPaymentRejectedEmailPayload(
        payment.user_email,
        payment.user_name,
        payment.project_title,
        adminNote
      );
    }

    logAudit(
      req.developerActor!,
      `PAYMENT_${decision.toUpperCase()}`,
      'payment',
      String(paymentId),
      `${payment.project_title} -> ${payment.user_email}`,
      getClientIp(req)
    );

    res.json({ ok: true, emailDispatch });
  });

  app.post('/api/dev/payment-methods', requireDeveloper, (req: AuthedRequest, res) => {
    const { name, code, account_number, instructions } = req.body || {};
    if (!name || !account_number) {
      res.status(400).json({ error: 'يرجى إدخال اسم وسيلة الدفع ورقم الحساب' });
      return;
    }
    const cleanCode =
      String(code || name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || `method_${Date.now()}`;
    const insert = db
      .prepare(
        'INSERT INTO payment_methods (name, code, account_number, instructions, is_active) VALUES (?, ?, ?, ?, 1)'
      )
      .run(String(name).trim(), cleanCode, String(account_number).trim(), String(instructions || '').trim());
    logAudit(req.developerActor!, 'PAYMENT_METHOD_ADDED', 'payment_method', String(insert.lastInsertRowid), String(name), getClientIp(req));
    res.status(201).json({ ok: true });
  });

  app.patch('/api/dev/payment-methods/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, account_number, instructions, is_active } = req.body || {};
    const existing = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'وسيلة الدفع غير موجودة' });
      return;
    }
    db.prepare(
      'UPDATE payment_methods SET name = ?, account_number = ?, instructions = ?, is_active = ? WHERE id = ?'
    ).run(
      name !== undefined ? String(name).trim() : existing.name,
      account_number !== undefined ? String(account_number).trim() : existing.account_number,
      instructions !== undefined ? String(instructions).trim() : existing.instructions,
      is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active,
      id
    );
    logAudit(req.developerActor!, 'PAYMENT_METHOD_UPDATED', 'payment_method', String(id), '', getClientIp(req));
    res.json({ ok: true });
  });

  app.delete('/api/dev/payment-methods/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const used = db.prepare('SELECT COUNT(*) as c FROM payments WHERE payment_method_id = ?').get(id) as { c: number };
    if (used.c > 0) {
      db.prepare('UPDATE payment_methods SET is_active = 0 WHERE id = ?').run(id);
    } else {
      db.prepare('DELETE FROM payment_methods WHERE id = ?').run(id);
    }
    res.json({ ok: true });
  });

  // Developer Tickets
  app.get('/api/dev/tickets/:id', requireDeveloper, (req, res) => {
    const ticketId = Number(req.params.id);
    const ticket = db
      .prepare(
        `SELECT t.*, u.name as user_name, u.email as user_email
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`
      )
      .get(ticketId);
    if (!ticket) {
      res.status(404).json({ error: 'التذكرة غير موجودة' });
      return;
    }
    const replies = db.prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC').all(ticketId);
    res.json({ ticket, replies });
  });

  app.post('/api/dev/tickets/:id/reply', requireDeveloper, async (req: AuthedRequest, res) => {
    const ticketId = Number(req.params.id);
    const message = String(req.body?.message || '').trim();
    const newStatus = req.body?.status ? String(req.body.status) : 'replied';
    if (!message) {
      res.status(400).json({ error: 'يرجى كتابة نص الرد' });
      return;
    }

    const ticket = db
      .prepare(
        `SELECT t.*, u.name as user_name, u.email as user_email
         FROM support_tickets t JOIN users u ON u.id = t.user_id WHERE t.id = ?`
      )
      .get(ticketId) as { id: number; user_id: number; subject: string; user_name: string; user_email: string } | undefined;

    if (!ticket) {
      res.status(404).json({ error: 'التذكرة غير موجودة' });
      return;
    }

    db.prepare(
      `INSERT INTO ticket_replies (ticket_id, sender_id, sender_role, sender_name, message, attachment_path)
       VALUES (?, NULL, 'developer', 'MOHAMMED EL ARABY', ?, '')`
    ).run(ticketId, message.slice(0, 4000));

    db.prepare("UPDATE support_tickets SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
      ['new', 'in_review', 'replied', 'closed'].includes(newStatus) ? newStatus : 'replied',
      ticketId
    );

    createNotification(
      ticket.user_id,
      'رد جديد على تذكرة الدعم الفني',
      `أضاف المطور رداً على تذكرتك: "${ticket.subject}"`,
      'info',
      '/support'
    );

    const emailDispatch = buildTicketReplyEmailPayload(ticket.user_email, ticket.user_name, ticket.subject, message);
    logAudit(req.developerActor!, 'TICKET_REPLIED', 'ticket', String(ticketId), 'email_prepared', getClientIp(req));

    const replies = db.prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? ORDER BY created_at ASC').all(ticketId);
    res.json({ replies, emailDispatch });
  });

  app.patch('/api/dev/tickets/:id/status', requireDeveloper, (req: AuthedRequest, res) => {
    const ticketId = Number(req.params.id);
    const status = String(req.body?.status || '');
    if (!['new', 'in_review', 'replied', 'closed'].includes(status)) {
      res.status(400).json({ error: 'حالة غير صالحة' });
      return;
    }
    db.prepare("UPDATE support_tickets SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, ticketId);
    logAudit(req.developerActor!, 'TICKET_STATUS_CHANGED', 'ticket', String(ticketId), status, getClientIp(req));
    res.json({ ok: true });
  });

  // Developer Users, Notifications, Settings & Backups
  app.patch('/api/dev/users/:id', requireDeveloper, (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const { is_active, email_verified } = req.body || {};
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | { id: number; email: string; name: string; is_active: number; email_verified: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }

    // Sub-admins cannot modify an account belonging to a Super Admin
    const isProtectedSuperUser = db
      .prepare("SELECT id FROM developers WHERE email = ? AND role = 'super_admin'")
      .get(String(existing.email || '').toLowerCase());
    if (isProtectedSuperUser && req.developerRole !== 'super_admin') {
      res.status(403).json({ error: 'مرفوض (403): لا يمكن للمطور الفرعي المساس بحساب المطور الأساسي' });
      return;
    }

    const nextActive = is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active;
    const nextVerified = email_verified !== undefined ? (email_verified ? 1 : 0) : existing.email_verified;

    db.prepare("UPDATE users SET is_active = ?, email_verified = ?, updated_at = datetime('now') WHERE id = ?").run(
      nextActive,
      nextVerified,
      userId
    );
    if (nextActive === 0) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }

    const action =
      is_active !== undefined && nextActive !== existing.is_active
        ? nextActive === 0
          ? 'USER_BANNED'
          : 'USER_UNBANNED'
        : 'USER_UPDATED';
    logAudit(
      req.developerActor!,
      action,
      'user',
      String(userId),
      `${existing.email} (active=${nextActive}, verified=${nextVerified})`,
      getClientIp(req),
      req.developerRole
    );
    res.json({ ok: true });
  });

  app.delete('/api/dev/users/:id', requireDeveloper, async (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const existing = db
      .prepare('SELECT id, name, email FROM users WHERE id = ?')
      .get(userId) as { id: number; name: string; email: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'المستخدم غير موجود' });
      return;
    }

    const isProtectedSuperUser = db
      .prepare("SELECT id FROM developers WHERE email = ? AND role = 'super_admin'")
      .get(String(existing.email || '').toLowerCase());
    if (isProtectedSuperUser && req.developerRole !== 'super_admin') {
      res.status(403).json({ error: 'مرفوض (403): لا يمكن للمطور الفرعي حذف حساب المطور الأساسي' });
      return;
    }

    const waRows = db
      .prepare('SELECT id FROM whatsapp_sessions WHERE user_id = ?')
      .all(userId) as Array<{ id: number }>;
    for (const ws of waRows) {
      await disconnectWhatsAppSession(ws.id, userId).catch(() => {});
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    logAudit(
      req.developerActor!,
      'USER_DELETED',
      'user',
      String(userId),
      `${existing.name} (${existing.email})`,
      getClientIp(req),
      req.developerRole
    );
    res.json({ ok: true });
  });

  app.post('/api/dev/notifications/send', requireDeveloper, (req: AuthedRequest, res) => {
    const { userId, title, body } = req.body || {};
    if (!title || !body) {
      res.status(400).json({ error: 'يرجى كتابة عنوان ومحتوى الإشعار' });
      return;
    }
    if (userId === 'all' || !userId) {
      const users = db.prepare('SELECT id FROM users WHERE is_active = 1').all() as Array<{ id: number }>;
      for (const u of users) {
        createNotification(u.id, String(title).trim(), String(body).trim(), 'info', '/dashboard');
      }
      logAudit(req.developerActor!, 'NOTIFICATION_BROADCAST', 'notification', 'all', String(title), getClientIp(req), req.developerRole);
    } else {
      createNotification(Number(userId), String(title).trim(), String(body).trim(), 'info', '/dashboard');
      logAudit(req.developerActor!, 'NOTIFICATION_SENT', 'notification', String(userId), String(title), getClientIp(req), req.developerRole);
    }
    res.json({ ok: true });
  });

  app.patch('/api/dev/settings', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const b = req.body || {};
    const allowedKeys = [
      'site_name',
      'site_tagline',
      'developer_name',
      'developer_title',
      'developer_bio',
      'support_hours',
      'email_sender_name',
    ];
    const upsert = db.prepare(
      `INSERT INTO site_settings (key, value, is_secret, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = excluded.is_secret, updated_at = datetime('now')`
    );
    for (const key of allowedKeys) {
      if (b[key] !== undefined) {
        upsert.run(key, String(b[key]).trim(), 0);
      }
    }
    // Always enforce hidden secret route in public navigation
    upsert.run('show_dev_nav', '0', 0);
    logAudit(req.developerActor!, 'SETTINGS_UPDATED', 'settings', 'site', '', getClientIp(req), req.developerRole);
    res.json({ ok: true });
  });

  app.post('/api/dev/settings/test-email', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const to = String(req.body?.toEmail || '').trim();
    if (!isValidEmail(to)) {
      res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح للاختبار' });
      return;
    }
    const cleanTo = normalizeEmail(to);
    logAudit(req.developerActor!, 'EMAIL_TEST', 'settings', cleanTo, 'emailjs_prepared', getClientIp(req), req.developerRole);
    res.json({
      emailDispatch: buildTestEmailPayload(cleanTo),
      message: 'تم تجهيز رسالة الاختبار للإرسال عبر EmailJS.',
    });
  });

  app.post('/api/dev/backup', requireDeveloper, requireSuperAdmin, (req: AuthedRequest, res) => {
    const file = backupDatabase();
    logAudit(req.developerActor!, 'DATABASE_BACKUP', 'database', path.basename(file), '', getClientIp(req), req.developerRole);
    res.json({ ok: true, filename: path.basename(file) });
  });

  // Vite Dev Middleware or Static Production Build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'المسار غير موجود' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname !== '/ws/termux') {
        return;
      }

      // Strict Same-Origin WebSocket check
      const origin = String(req.headers.origin || '');
      const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      let originHost = '';
      try {
        originHost = origin ? new URL(origin).host : '';
      } catch {
        originHost = '';
      }
      if (!originHost || !rawHost || originHost !== rawHost) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const ticket = reqUrl.searchParams.get('ticket') || '';
      const verified = consumeTermuxWsTicket(ticket);
      if (!verified) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const requestedSessionId = reqUrl.searchParams.get('sessionId') || '';
      const projectId = Number(reqUrl.searchParams.get('projectId') || 0);
      const cols = Math.max(20, Math.min(400, Number(reqUrl.searchParams.get('cols') || 96)));
      const rows = Math.max(8, Math.min(200, Number(reqUrl.searchParams.get('rows') || 28)));

      let session = requestedSessionId ? getTermuxSession(requestedSessionId) : undefined;
      if (!session) {
        const project = db
          .prepare('SELECT id, slug, workspace_dir FROM projects WHERE id = ?')
          .get(projectId) as { id: number; slug: string; workspace_dir: string } | undefined;
        if (!project) {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }
        session = createTermuxSession({
          projectId: project.id,
          projectSlug: project.slug,
          workspaceDir: project.workspace_dir,
          cols,
          rows,
        });
      }

      const activeSession = session;
      wss.handleUpgrade(req, socket, head, (ws) => {
        attachWebSocketToTermuxSession(ws, activeSession);
      });
    } catch {
      socket.destroy();
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MOHAMMED EL ARABY server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
