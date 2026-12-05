import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WORKSPACES_DIR } from './db.ts';
import { resolveSafeWorkspacePath } from './security.ts';
import { parseTermuxScript, type ParsedTermuxCommand } from '../src/utils/validation.ts';

interface RuntimeState {
  status: 'stopped' | 'running' | 'error';
  pid: number | null;
  startedAt: string | null;
  cwd: string;
  logs: Array<{ time: string; stream: 'stdout' | 'stderr' | 'system'; text: string }>;
  process: ChildProcess | null;
}

const projectRuntimes = new Map<number, RuntimeState>();

function ensureRuntime(projectId: number): RuntimeState {
  let state = projectRuntimes.get(projectId);
  if (!state) {
    state = { status: 'stopped', pid: null, startedAt: null, cwd: '', logs: [], process: null };
    projectRuntimes.set(projectId, state);
  }
  return state;
}

function appendLog(projectId: number, stream: 'stdout' | 'stderr' | 'system', text: string): void {
  const state = ensureRuntime(projectId);
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  const time = new Date().toISOString().slice(11, 19);
  for (const line of lines) {
    state.logs.push({ time, stream, text: line });
  }
  if (state.logs.length > 250) {
    state.logs = state.logs.slice(-250);
  }
}

export function getProjectRuntimeStatus(projectId: number) {
  const state = ensureRuntime(projectId);
  return {
    status: state.status,
    pid: state.pid,
    startedAt: state.startedAt,
    cwd: state.cwd,
    logs: state.logs,
  };
}

function resolveInCwd(workspacePath: string, currentCwd: string, relTarget: string): string | null {
  const combined = currentCwd ? path.posix.join(currentCwd, relTarget) : relTarget;
  return resolveSafeWorkspacePath(workspacePath, combined);
}

function toWorkspaceRelative(workspacePath: string, targetPath: string): string {
  const rel = path.relative(workspacePath, targetPath).replace(/\\/g, '/');
  return rel === '.' ? '' : rel;
}

function findEntryFile(workspacePath: string): string | null {
  const pkgPath = path.join(workspacePath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { main?: string };
      if (pkg.main) {
        const resolved = resolveSafeWorkspacePath(workspacePath, pkg.main);
        if (resolved && fs.existsSync(resolved)) return pkg.main;
      }
    } catch {
      // ignore invalid package.json
    }
  }
  for (const candidate of [
    'index.js',
    'src/index.js',
    'bot.js',
    'whatsapp.js',
    'engine.js',
    'main.js',
    'main.py',
    'bot.py',
    'app.py',
    'src/main.py',
  ]) {
    if (fs.existsSync(path.join(workspacePath, candidate))) {
      return candidate;
    }
  }
  return null;
}

export function startProjectProcess(projectId: number, workspaceDir: string) {
  const workspacePath = path.resolve(WORKSPACES_DIR, workspaceDir);
  if (!workspacePath.startsWith(WORKSPACES_DIR + path.sep) || !fs.existsSync(workspacePath)) {
    throw new Error('مجلد المشروع غير موجود');
  }

  const state = ensureRuntime(projectId);
  if (state.process) {
    stopProjectProcess(projectId);
  }

  const entryFile = findEntryFile(workspacePath);
  if (!entryFile) {
    throw new Error('لم يتم العثور على ملف تشغيل رئيسي (مثل index.js أو main.py)');
  }

  const isPython = entryFile.toLowerCase().endsWith('.py');
  const execBin = isPython ? 'python3' : process.execPath;

  const child = spawn(execBin, [entryFile], {
    cwd: workspacePath,
    shell: false,
    env: {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      NODE_ENV: 'production',
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      HOME: workspacePath,
      PROJECT_ID: String(projectId),
    },
  });

  state.process = child;
  state.pid = child.pid ?? null;
  state.status = 'running';
  state.startedAt = new Date().toISOString();
  appendLog(projectId, 'system', `تم تشغيل ${entryFile} عبر ${isPython ? 'Python 3' : 'Node.js'} (PID: ${child.pid ?? '-'})`);

  child.stdout?.on('data', (chunk) => {
    appendLog(projectId, 'stdout', String(chunk));
  });

  child.stderr?.on('data', (chunk) => {
    appendLog(projectId, 'stderr', String(chunk));
  });

  child.on('exit', (code, signal) => {
    appendLog(
      projectId,
      'system',
      `توقف التشغيل (code: ${code ?? 'null'}, signal: ${signal ?? 'none'})`
    );
    state.process = null;
    state.pid = null;
    state.status = code && code !== 0 ? 'error' : 'stopped';
  });

  return getProjectRuntimeStatus(projectId);
}

export function stopProjectProcess(projectId: number) {
  const state = ensureRuntime(projectId);
  if (state.process) {
    try {
      state.process.kill('SIGTERM');
    } catch {
      // ignore
    }
    state.process = null;
  }
  state.pid = null;
  state.status = 'stopped';
  appendLog(projectId, 'system', 'تم إيقاف تشغيل المشروع يدوياً.');
  return getProjectRuntimeStatus(projectId);
}

function spawnSandboxedScript(
  projectId: number,
  workspacePath: string,
  execCwd: string,
  execBin: string,
  args: string[],
  commandLabel: string
): Promise<{ output: string; exitCode: number }> {
  return new Promise((resolve) => {
    const child = spawn(execBin, args, {
      cwd: execCwd,
      shell: false,
      env: {
        PATH: '/usr/local/bin:/usr/bin:/bin',
        NODE_ENV: 'production',
        PYTHONUNBUFFERED: '1',
        PYTHONDONTWRITEBYTECODE: '1',
        HOME: workspacePath,
      },
    });
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      output += '\n[تم إيقاف الأمر بعد انتهاء المهلة 10 ثوانٍ]';
    }, 10000);
    child.stdout?.on('data', (d) => {
      output += String(d);
    });
    child.stderr?.on('data', (d) => {
      output += String(d);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      const msg = `تعذر تشغيل المفسّر: ${err.message}`;
      appendLog(projectId, 'stderr', `$ ${commandLabel}\n${msg}`);
      resolve({ output: msg, exitCode: 1 });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let trimmed = output.trim() || '(تم التنفيذ بدون مخرجات)';
      if (
        code !== 0 &&
        /ReferenceError:\s*(cat|ls|cd|mkdir|touch|rm|pwd|clear|echo|python3?)\s+is not defined/i.test(trimmed)
      ) {
        trimmed +=
          '\nتلميح: يبدو أن الملف يحتوي على أمر Terminal وليس كود JavaScript. اكتب أوامر الشيل في موجه MOHAMED TERMINAL بالأسفل، واكتب كود JS أو Python في محرر الكود.';
      }
      appendLog(projectId, code === 0 ? 'stdout' : 'stderr', `$ ${commandLabel}\n${trimmed}`);
      resolve({ output: trimmed, exitCode: code ?? 0 });
    });
  });
}

export async function runWorkspaceFile(
  projectId: number,
  workspaceDir: string,
  relFilePath: string
): Promise<{ output: string; exitCode: number }> {
  const cleanRel = relFilePath.trim().replace(/^\/+/, '');
  const ext = path.extname(cleanRel).toLowerCase();
  if (ext === '.py') {
    const workspacePath = path.resolve(WORKSPACES_DIR, workspaceDir);
    const target = resolveSafeWorkspacePath(workspacePath, cleanRel);
    if (!target || !fs.existsSync(target)) {
      const msg = `ملف بايثون غير موجود: ${cleanRel}`;
      appendLog(projectId, 'stderr', msg);
      return { output: msg, exitCode: 1 };
    }
    return spawnSandboxedScript(projectId, workspacePath, workspacePath, 'python3', [target], `python3 ${cleanRel}`);
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const workspacePath = path.resolve(WORKSPACES_DIR, workspaceDir);
    const target = resolveSafeWorkspacePath(workspacePath, cleanRel);
    if (!target || !fs.existsSync(target)) {
      const msg = `ملف التنفيذ غير موجود: ${cleanRel}`;
      appendLog(projectId, 'stderr', msg);
      return { output: msg, exitCode: 1 };
    }
    return spawnSandboxedScript(projectId, workspacePath, workspacePath, process.execPath, [target], `node ${cleanRel}`);
  }
  const msg = `نوع الملف (${ext || 'غير محدد'}) غير قابل للتشغيل المباشر؛ يدعم MOHAMED TERMINAL ملفات .js و .py`;
  appendLog(projectId, 'stderr', msg);
  return { output: msg, exitCode: 1 };
}

async function executeSingleParsedCommand(
  projectId: number,
  workspacePath: string,
  workspaceDir: string,
  parsed: ParsedTermuxCommand,
  rawLabel: string
): Promise<{ output: string; exitCode: number; cleared?: boolean; touchedFile?: string }> {
  const state = ensureRuntime(projectId);
  const currentAbsDir = state.cwd ? path.resolve(workspacePath, state.cwd) : workspacePath;

  if (parsed.binary === 'clear') {
    state.logs = [];
    return { output: '', exitCode: 0, cleared: true };
  }

  if (parsed.binary === 'help') {
    const helpText = [
      'أوامر MOHAMED TERMINAL المتاحة في البيئة المعزولة:',
      '  ls [-la] [dir]        عرض الملفات والمجلدات',
      '  cd <dir | .. | ~>     التنقل بين مجلدات المشروع',
      '  pwd                   عرض المسار الحالي داخل المشروع',
      '  mkdir <dir>           إنشاء مجلد جديد',
      '  touch <file>          إنشاء ملف فارغ',
      '  cat <file>            عرض محتوى ملف',
      '  cat > <file>          إنشاء/تعديل ملف عبر الطرفية (أو cat << EOF > file)',
      '  echo "text" > <file>  كتابة نص داخل ملف',
      '  mv <src> <dst>        نقل أو إعادة تسمية ملف',
      '  cp <src> <dst>        نسخ ملف داخل المشروع',
      '  rm [-rf] <path>       حذف ملف أو مجلد داخل المشروع',
      '  node <file.js>        تشغيل ملف JavaScript',
      '  python3 <file.py>     تشغيل ملف Python 3',
      '  clear                 مسح سجل الطرفية',
    ].join('\n');
    appendLog(projectId, 'stdout', helpText);
    return { output: helpText, exitCode: 0 };
  }

  if (parsed.binary === 'pwd') {
    const out = state.cwd ? `/workspace/${workspaceDir}/${state.cwd}` : `/workspace/${workspaceDir}`;
    appendLog(projectId, 'stdout', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0 };
  }

  if (parsed.binary === 'cd') {
    const rawDest = parsed.args[0] || '';
    if (!rawDest || rawDest === '~') {
      state.cwd = '';
      appendLog(projectId, 'system', `$ ${rawLabel}\n/workspace/${workspaceDir}`);
      return { output: `/workspace/${workspaceDir}`, exitCode: 0 };
    }
    if (rawDest === '.') {
      const out = state.cwd ? `/workspace/${workspaceDir}/${state.cwd}` : `/workspace/${workspaceDir}`;
      appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
      return { output: out, exitCode: 0 };
    }

    const joined = path.posix.normalize(state.cwd ? `${state.cwd}/${rawDest}` : rawDest).replace(/^\/+/, '');
    if (joined === '.' || joined === '') {
      state.cwd = '';
      appendLog(projectId, 'system', `$ ${rawLabel}\n/workspace/${workspaceDir}`);
      return { output: `/workspace/${workspaceDir}`, exitCode: 0 };
    }
    if (joined === '..' || joined.startsWith('../')) {
      const msg = 'غير مسموح بالخروج أعلى من مجلد المشروع الجذري';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const target = resolveSafeWorkspacePath(workspacePath, joined);
    if (!target || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      const msg = `المجلد غير موجود: ${rawDest}`;
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    state.cwd = toWorkspaceRelative(workspacePath, target);
    const out = state.cwd ? `/workspace/${workspaceDir}/${state.cwd}` : `/workspace/${workspaceDir}`;
    appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0 };
  }

  if (parsed.binary === 'echo') {
    const text = parsed.args.join(' ');
    if (parsed.redirectTarget) {
      const target = resolveInCwd(workspacePath, state.cwd, parsed.redirectTarget);
      if (!target) {
        const msg = 'مسار الملف غير مسموح به';
        appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
        return { output: msg, exitCode: 1 };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const content = parsed.writeContent ?? `${text}\n`;
      if (parsed.redirectMode === 'append') {
        fs.appendFileSync(target, content, 'utf8');
      } else {
        fs.writeFileSync(target, content, 'utf8');
      }
      const relOut = toWorkspaceRelative(workspacePath, target);
      const out = `تم ${parsed.redirectMode === 'append' ? 'الإلحاق إلى' : 'حفظ'} ${relOut}`;
      appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
      return { output: out, exitCode: 0, touchedFile: relOut };
    }
    appendLog(projectId, 'stdout', `$ ${rawLabel}\n${text}`);
    return { output: text, exitCode: 0 };
  }

  if (parsed.binary === 'cat' && parsed.redirectTarget) {
    const target = resolveInCwd(workspacePath, state.cwd, parsed.redirectTarget);
    if (!target) {
      const msg = 'مسار الملف غير مسموح به';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const content = parsed.writeContent ?? '';
    if (parsed.redirectMode === 'append') {
      fs.appendFileSync(target, content, 'utf8');
    } else {
      fs.writeFileSync(target, content, 'utf8');
    }
    const relOut = toWorkspaceRelative(workspacePath, target);
    const bytes = Buffer.byteLength(content, 'utf8');
    const out =
      bytes > 0
        ? `تم ${parsed.redirectMode === 'append' ? 'إلحاق' : 'حفظ'} ${relOut} (${bytes} bytes)`
        : `تم إنشاء/تهيئة الملف ${relOut} (يمكنك كتابة الكود في محرر الأكواد أو إكمال الإدخال)`;
    appendLog(projectId, 'system', `$ ${rawLabel.split('\n')[0]}\n${out}`);
    return { output: out, exitCode: 0, touchedFile: relOut };
  }

  if (parsed.binary === 'ls') {
    const detailed = parsed.args.some((a) => a.startsWith('-') && a.includes('l'));
    const rel = parsed.args.find((a) => !a.startsWith('-')) || '';
    const target = rel ? resolveInCwd(workspacePath, state.cwd, rel) : currentAbsDir;
    if (!target || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
      const msg = 'المجلد غير موجود';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const entries = fs.readdirSync(target, { withFileTypes: true });
    const items = detailed
      ? entries.map((d) => {
          const full = path.join(target, d.name);
          const size = d.isDirectory() ? '<DIR>' : `${fs.statSync(full).size}B`;
          return `${d.isDirectory() ? 'd' : '-'}  ${size.padStart(8)}  ${d.isDirectory() ? `${d.name}/` : d.name}`;
        })
      : entries.map((d) => (d.isDirectory() ? `${d.name}/` : d.name));
    const out = items.join(detailed ? '\n' : '  ') || '(مجلد فارغ)';
    appendLog(projectId, 'stdout', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0 };
  }

  if (parsed.binary === 'cat' || parsed.binary === 'head' || parsed.binary === 'tail' || parsed.binary === 'wc') {
    const rel = parsed.args.find((a) => !a.startsWith('-'));
    if (!rel) {
      const msg = 'يرجى تحديد اسم الملف';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const target = resolveInCwd(workspacePath, state.cwd, rel);
    if (!target || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      const msg = `الملف غير موجود: ${rel}`;
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const content = fs.readFileSync(target, 'utf8');
    let out = content;
    if (parsed.binary === 'head') out = content.split('\n').slice(0, 20).join('\n');
    if (parsed.binary === 'tail') out = content.split('\n').slice(-20).join('\n');
    if (parsed.binary === 'wc') {
      const lines = content.split('\n').length;
      const bytes = Buffer.byteLength(content, 'utf8');
      out = `${lines} lines, ${bytes} bytes`;
    }
    appendLog(projectId, 'stdout', `$ ${rawLabel}\n${out || '(ملف فارغ)'}`);
    return { output: out, exitCode: 0 };
  }

  if (parsed.binary === 'mkdir') {
    const dirs = parsed.args.filter((a) => !a.startsWith('-'));
    if (dirs.length === 0) {
      const msg = 'يرجى تحديد اسم المجلد';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    for (const rel of dirs) {
      const target = resolveInCwd(workspacePath, state.cwd, rel);
      if (!target) {
        const msg = 'مسار غير مسموح به';
        appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
        return { output: msg, exitCode: 1 };
      }
      fs.mkdirSync(target, { recursive: true });
    }
    const out = `تم إنشاء المجلد: ${dirs.join(', ')}`;
    appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0 };
  }

  if (parsed.binary === 'touch') {
    const files = parsed.args.filter((a) => !a.startsWith('-'));
    if (files.length === 0) {
      const msg = 'يرجى تحديد اسم الملف';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    let lastRel = '';
    for (const rel of files) {
      const target = resolveInCwd(workspacePath, state.cwd, rel);
      if (!target) {
        const msg = 'مسار غير مسموح به';
        appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
        return { output: msg, exitCode: 1 };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (!fs.existsSync(target)) fs.writeFileSync(target, '', 'utf8');
      lastRel = toWorkspaceRelative(workspacePath, target);
    }
    const out = `تم إنشاء الملف: ${files.join(', ')}`;
    appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0, touchedFile: lastRel };
  }

  if (parsed.binary === 'mv' || parsed.binary === 'cp') {
    const paths = parsed.args.filter((a) => !a.startsWith('-'));
    if (paths.length < 2) {
      const msg = `الاستخدام: ${parsed.binary} <المصدر> <الوجهة>`;
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const srcTarget = resolveInCwd(workspacePath, state.cwd, paths[0]);
    const dstTarget = resolveInCwd(workspacePath, state.cwd, paths[1]);
    if (!srcTarget || !dstTarget || !fs.existsSync(srcTarget)) {
      const msg = 'المسار المصدر غير موجود أو غير مسموح به';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    fs.mkdirSync(path.dirname(dstTarget), { recursive: true });
    if (parsed.binary === 'mv') {
      fs.renameSync(srcTarget, dstTarget);
    } else {
      fs.cpSync(srcTarget, dstTarget, { recursive: true });
    }
    const relOut = toWorkspaceRelative(workspacePath, dstTarget);
    const out = `${parsed.binary === 'mv' ? 'تم النقل' : 'تم النسخ'} إلى ${relOut}`;
    appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0, touchedFile: fs.statSync(dstTarget).isFile() ? relOut : undefined };
  }

  if (parsed.binary === 'rm') {
    const targets = parsed.args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) {
      const msg = 'يرجى تحديد اسم الملف أو المجلد للحذف';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    for (const rel of targets) {
      const target = resolveInCwd(workspacePath, state.cwd, rel);
      if (!target || target === workspacePath || !fs.existsSync(target)) {
        const msg = `المسار غير موجود أو غير مسموح بحذفه: ${rel}`;
        appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
        return { output: msg, exitCode: 1 };
      }
      fs.rmSync(target, { recursive: true, force: true });
    }
    const out = `تم حذف ${targets.join(', ')}`;
    appendLog(projectId, 'system', `$ ${rawLabel}\n${out}`);
    return { output: out, exitCode: 0 };
  }

  if (parsed.binary === 'node') {
    if (parsed.args[0] === '-v' || parsed.args[0] === '--version') {
      return spawnSandboxedScript(projectId, workspacePath, currentAbsDir, process.execPath, ['-v'], rawLabel);
    }
    const entry = parsed.args[0];
    if (!entry) {
      const msg = 'يرجى تحديد ملف للتشغيل مثل: node index.js';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const target = resolveInCwd(workspacePath, state.cwd, entry);
    if (!target || !fs.existsSync(target)) {
      const msg = `ملف التنفيذ غير موجود: ${entry}`;
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    return spawnSandboxedScript(projectId, workspacePath, currentAbsDir, process.execPath, [target], rawLabel);
  }

  if (parsed.binary === 'python' || parsed.binary === 'python3') {
    if (parsed.args[0] === '-v' || parsed.args[0] === '-V' || parsed.args[0] === '--version') {
      return spawnSandboxedScript(projectId, workspacePath, currentAbsDir, 'python3', ['--version'], rawLabel);
    }
    const entry = parsed.args[0];
    if (!entry) {
      const msg = 'يرجى تحديد ملف بايثون للتشغيل مثل: python3 main.py';
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    const target = resolveInCwd(workspacePath, state.cwd, entry);
    if (!target || !fs.existsSync(target)) {
      const msg = `ملف بايثون غير موجود: ${entry}`;
      appendLog(projectId, 'stderr', `$ ${rawLabel}\n${msg}`);
      return { output: msg, exitCode: 1 };
    }
    return spawnSandboxedScript(projectId, workspacePath, currentAbsDir, 'python3', [target], rawLabel);
  }

  return { output: 'أمر غير مدعوم', exitCode: 1 };
}

export async function executeSafeTermuxCommand(
  projectId: number,
  workspaceDir: string,
  commandLine: string
): Promise<{ output: string; exitCode: number; cleared?: boolean; cwd?: string; touchedFile?: string }> {
  const workspacePath = path.resolve(WORKSPACES_DIR, workspaceDir);
  if (!workspacePath.startsWith(WORKSPACES_DIR + path.sep)) {
    return { output: 'مسار مساحة العمل غير صالح', exitCode: 1 };
  }
  fs.mkdirSync(workspacePath, { recursive: true });

  const script = parseTermuxScript(commandLine);
  if (!script.allowed) {
    appendLog(projectId, 'stderr', `$ ${commandLine}\n${script.reason}`);
    return { output: script.reason || 'أمر مرفوض', exitCode: 1, cwd: ensureRuntime(projectId).cwd };
  }

  let lastResult: { output: string; exitCode: number; cleared?: boolean; touchedFile?: string } = {
    output: '',
    exitCode: 0,
  };
  const outputs: string[] = [];

  for (const cmd of script.commands) {
    const label = cmd.redirectTarget
      ? `${cmd.binary} ${cmd.redirectMode === 'append' ? '>>' : '>'} ${cmd.redirectTarget}`
      : [cmd.binary, ...cmd.args].join(' ');
    lastResult = await executeSingleParsedCommand(projectId, workspacePath, workspaceDir, cmd, label);
    if (lastResult.output) outputs.push(lastResult.output);
    if (lastResult.exitCode !== 0) break;
  }

  return {
    output: outputs.join('\n'),
    exitCode: lastResult.exitCode,
    cleared: lastResult.cleared,
    cwd: ensureRuntime(projectId).cwd,
    touchedFile: lastResult.touchedFile,
  };
}
