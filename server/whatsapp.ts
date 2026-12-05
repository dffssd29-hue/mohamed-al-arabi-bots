import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  db,
  PUBLISHED_RELEASES_DIR,
  SANDBOXES_DIR,
  WA_AUTH_DIR,
  WORKSPACES_DIR,
} from './db.ts';
import { decryptServerValue } from './security.ts';
import {
  buildIsolatedSessionKey,
  buildOfflineBotStatus,
  computeContainerHostname,
  computeContainerUid,
  mapBotIpcEventToSessionUpdate,
  parseBotStdoutLine,
  resolvePublishedBotEntry,
  shouldPreserveAwaitingCodeOnExit,
  toSandboxMethodMode,
  type BotIpcEvent,
  type BotSessionPatch,
} from '../src/utils/botRuntime.ts';
import type { BotCommandRule } from '../src/utils/validation.ts';

export interface WhatsAppBotLogEntry {
  time: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export const DEFAULT_BOT_COMMANDS: BotCommandRule[] = [
  {
    trigger: '!ping',
    response: 'يعمل {bot_name} بنجاح واستقرار عبر منصة MOHAMMED EL ARABY.',
    enabled: true,
  },
  {
    trigger: '!menu',
    response: 'مرحباً بك في {bot_name}!\nالأوامر المتاحة:\n• !ping - فحص حالة البوت\n• !menu - عرض القائمة\n• !help - طلب المساعدة',
    enabled: true,
  },
  {
    trigger: '!help',
    response: 'أرسل !menu لعرض أوامر {bot_name} المتاحة.',
    enabled: true,
  },
];

// Stored outside /tmp so per-container mount --bind on /tmp never hides the host scripts.
const BOT_RUNTIME_DIR = '/opt/mohamed-bot-runtime';
const BOT_HOST_SCRIPT = path.join(BOT_RUNTIME_DIR, 'bot_host.cjs');
const CONTAINER_INIT_SCRIPT = path.join(BOT_RUNTIME_DIR, 'container_init.py');

const activeBotProcesses = new Map<number, ChildProcess>();
const supersededProcesses = new WeakSet<ChildProcess>();
const pendingTimers = new Map<number, NodeJS.Timeout>();
const autoRestartTimers = new Map<number, NodeJS.Timeout>();
const manualStopSet = new Set<number>();

const sessionUpdateEmitter = new EventEmitter();
sessionUpdateEmitter.setMaxListeners(300);

export function subscribeUserWhatsAppUpdates(
  userId: number,
  listener: (sessionId: number) => void
): () => void {
  const eventName = `user:${userId}`;
  sessionUpdateEmitter.on(eventName, listener);
  return () => {
    sessionUpdateEmitter.off(eventName, listener);
  };
}

function notifyUserSessionUpdate(userId: number, sessionId: number): void {
  sessionUpdateEmitter.emit(`user:${userId}`, sessionId);
}

const BOT_HOST_CJS_SOURCE = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

const workspaceDir = process.cwd();
const entryRel = process.env.WA_ENTRY_FILE || '';
const entryAbs = path.resolve(workspaceDir, entryRel);
const linkMethod = process.env.WA_LINK_METHOD === 'qr' ? 'qr' : 'pairing';
const codeMode = (process.env.METHOD || process.env.WA_CODE_MODE) === 'qr' ? 'qr' : 'code';
const phoneNumber = process.env.PHONE_NUMBER || process.env.WA_PHONE_NUMBER || '';
const sessionId = process.env.WA_SESSION_ID || '';
const userId = process.env.USER_ID || process.env.WA_USER_ID || '';
const projectId = process.env.PROJECT_ID || process.env.WA_PROJECT_ID || '';
const authDir = process.env.WA_AUTH_DIR || '';
const sessionsDir = process.env.SESSIONS_DIR || path.join(workspaceDir, 'sessions');
const sessionKey = process.env.WA_SESSION_KEY || (userId && projectId ? userId + '_' + projectId : 'u' + userId + '_s' + sessionId);

function sendEvent(payload) {
  try {
    if (typeof process.send === 'function') {
      process.send(payload);
    } else {
      process.stdout.write('__WA_EVENT__:' + JSON.stringify(payload) + '\\n');
    }
  } catch {
    // ignore IPC write error
  }
}

const trackedSockets = new Set();
let socketCreatedCount = 0;
let baileysActivityCount = 0;
let entryModuleRecord = null;
let loadedBotModule = null;

function observeSocket(sock) {
  if (!sock || typeof sock !== 'object' || sock.__waHostObserved) return sock;
  sock.__waHostObserved = true;
  socketCreatedCount += 1;
  baileysActivityCount += 1;
  trackedSockets.add(sock);

  if (typeof sock.requestPairingCode === 'function') {
    const origRequestPairingCode = sock.requestPairingCode.bind(sock);
    sock.requestPairingCode = async function (...args) {
      const code = await origRequestPairingCode(...args);
      if (code) {
        sendEvent({ type: 'pairing_code', code: String(code) });
      }
      return code;
    };
  }

  if (sock.ev && typeof sock.ev.on === 'function') {
    sock.ev.on('connection.update', (update) => {
      if (!update || typeof update !== 'object') return;
      if (update.qr) {
        sendEvent({ type: 'qr', qr: String(update.qr), explicit: false });
      }
      if (update.connection === 'open') {
        sendEvent({ type: 'status', status: 'connected' });
      } else if (update.connection === 'close') {
        const statusCode = update.lastDisconnect && update.lastDisconnect.error && update.lastDisconnect.error.output
          ? update.lastDisconnect.error.output.statusCode
          : undefined;
        if (statusCode === 401) {
          sendEvent({ type: 'status', status: 'disconnected', message: 'تم تسجيل الخروج من واتساب' });
        } else {
          sendEvent({ type: 'status', status: 'reconnecting' });
        }
      }
    });
  }

  return sock;
}

function wrapBaileysExports(mod) {
  if (!mod || mod.__waHostWrapped) return mod;
  const origDefault = typeof mod.default === 'function' ? mod.default : typeof mod.makeWASocket === 'function' ? mod.makeWASocket : null;
  if (!origDefault) return mod;

  const wrappedMakeWA = function (...args) {
    baileysActivityCount += 1;
    const sock = origDefault.apply(this, args);
    return observeSocket(sock);
  };

  const extraWraps = { default: wrappedMakeWA, makeWASocket: wrappedMakeWA, __waHostWrapped: true };
  if (typeof mod.useMultiFileAuthState === 'function') {
    const origAuth = mod.useMultiFileAuthState;
    extraWraps.useMultiFileAuthState = function (...args) {
      baileysActivityCount += 1;
      return origAuth.apply(this, args);
    };
  }
  if (typeof mod.fetchLatestWaWebVersion === 'function') {
    const origVersion = mod.fetchLatestWaWebVersion;
    extraWraps.fetchLatestWaWebVersion = function (...args) {
      baileysActivityCount += 1;
      return origVersion.apply(this, args);
    };
  }

  try {
    return Object.assign({}, mod, extraWraps);
  } catch {
    return mod;
  }
}

function wrapConfigExports(mod) {
  if (!mod || typeof mod !== 'object' || mod.__waConfigObserved) return mod;
  if (typeof mod.updateUser === 'function') {
    const origUpdate = mod.updateUser.bind(mod);
    mod.updateUser = function (uid, patch, ...rest) {
      try {
        if (patch && typeof patch === 'object') {
          if (patch.pairing_code) {
            sendEvent({ type: 'pairing_code', code: String(patch.pairing_code) });
          }
          if (patch.qr_code) {
            sendEvent({ type: 'qr', qr: String(patch.qr_code), explicit: true });
          }
          if (patch.status) {
            sendEvent({
              type: 'status',
              status: String(patch.status),
              pairingCode: patch.pairing_code ? String(patch.pairing_code) : undefined,
              qr: patch.qr_code ? String(patch.qr_code) : undefined,
            });
          }
        }
      } catch {
        // ignore observer errors
      }
      return origUpdate(uid, patch, ...rest);
    };
  }
  mod.__waConfigObserved = true;
  return mod;
}

const workspaceRequire = Module.createRequire(path.join(workspaceDir, 'package.json'));

function isCjsSource(source) {
  const hasCjs = /\\b(?:require\\s*\\(|module\\.exports\\b|exports\\.[A-Za-z0-9_$]+\\s*=)/.test(source);
  const hasEsm = /^\\s*(?:import\\s+(?:[A-Za-z0-9_{}*\\s,]+from\\s+)?['"]|export\\s+(?:default|const|let|var|function|async\\s+function|class|\\{))/m.test(source);
  return hasCjs && !hasEsm;
}

function resolveLocalFile(fromDir, request) {
  const base = path.resolve(fromDir, request);
  const candidates = [
    base,
    base + '.js',
    base + '.cjs',
    base + '.json',
    path.join(base, 'index.js'),
    path.join(base, 'index.cjs'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return c;
    }
  }
  return null;
}

const cjsCache = new Map();

const appRootRequire = process.env.APP_NODE_MODULES
  ? Module.createRequire(path.join(process.env.APP_NODE_MODULES, 'package.json'))
  : workspaceRequire;

function loadWorkspaceCjsFile(filePath) {
  const resolved = path.resolve(filePath);
  if (cjsCache.has(resolved)) {
    return cjsCache.get(resolved).exports;
  }

  if (resolved.endsWith('.json')) {
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    cjsCache.set(resolved, { exports: parsed });
    return parsed;
  }

  const modRecord = { exports: {}, filename: resolved, id: resolved, loaded: false };
  if (!entryModuleRecord && resolved === entryAbs) {
    entryModuleRecord = modRecord;
  }
  cjsCache.set(resolved, modRecord);

  const localDir = path.dirname(resolved);
  const fallbackReq = Module.createRequire(resolved);
  const resolveExternalModule = (req) => {
    try {
      return fallbackReq(req);
    } catch (err) {
      if (err && err.code === 'MODULE_NOT_FOUND') {
        return appRootRequire(req);
      }
      throw err;
    }
  };

  const customRequire = function (req) {
    if (req === '@whiskeysockets/baileys') {
      return wrapBaileysExports(resolveExternalModule(req));
    }
    if (req.startsWith('./') || req.startsWith('../')) {
      const target = resolveLocalFile(localDir, req);
      if (target) {
        let exported;
        if (target.endsWith('.json')) {
          exported = JSON.parse(fs.readFileSync(target, 'utf8'));
        } else {
          const src = fs.readFileSync(target, 'utf8');
          if (target.endsWith('.cjs') || isCjsSource(src)) {
            exported = loadWorkspaceCjsFile(target);
          } else {
            exported = fallbackReq(target);
          }
        }
        if (/\\/config(\\.js|\\.cjs)?$/.test(target.replace(/\\\\/g, '/'))) {
          exported = wrapConfigExports(exported);
        }
        return exported;
      }
    }
    const loaded = resolveExternalModule(req);
    if (req === './config' || req.endsWith('/config')) {
      return wrapConfigExports(loaded);
    }
    return loaded;
  };
  customRequire.resolve = fallbackReq.resolve;
  customRequire.cache = fallbackReq.cache;
  customRequire.main = entryModuleRecord || modRecord;

  const code = fs.readFileSync(resolved, 'utf8');
  const wrapped = '(function (exports, require, module, __filename, __dirname) {\\n' + code + '\\n});';
  const compiled = vm.runInThisContext(wrapped, { filename: resolved });
  compiled.call(modRecord.exports, modRecord.exports, customRequire, modRecord, resolved, localDir);
  modRecord.loaded = true;

  if (/\\/config(\\.js|\\.cjs)?$/.test(resolved.replace(/\\\\/g, '/'))) {
    modRecord.exports = wrapConfigExports(modRecord.exports);
  }
  return modRecord.exports;
}

const origModuleLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const result = origModuleLoad.apply(this, arguments);
  if (request === '@whiskeysockets/baileys') {
    return wrapBaileysExports(result);
  }
  if (request === './config' || (typeof request === 'string' && request.endsWith('/config'))) {
    return wrapConfigExports(result);
  }
  return result;
};

try {
  let baileysOrig = null;
  try {
    baileysOrig = workspaceRequire('@whiskeysockets/baileys');
  } catch {
    try { baileysOrig = require('@whiskeysockets/baileys'); } catch { baileysOrig = null; }
  }
  if (baileysOrig && typeof Module.registerHooks === 'function') {
    const origDefault = typeof baileysOrig.default === 'function' ? baileysOrig.default : baileysOrig.makeWASocket;
    globalThis.__waBaileysOrig = baileysOrig;
    globalThis.__waWrappedMakeWA = function (...args) {
      const sock = origDefault.apply(this, args);
      return observeSocket(sock);
    };
    const keys = Object.keys(baileysOrig).filter(
      (k) => k !== 'default' && k !== 'makeWASocket' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k)
    );
    const reexports = keys.map((k) => 'export const ' + k + ' = __b[' + JSON.stringify(k) + '];').join('\\n');
    const proxySource =
      'const __b = globalThis.__waBaileysOrig;\\n' +
      'export const makeWASocket = globalThis.__waWrappedMakeWA;\\n' +
      'export default globalThis.__waWrappedMakeWA;\\n' +
      reexports;

    Module.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === '@whiskeysockets/baileys') {
          return { url: 'baileys-tap://proxy', shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === 'baileys-tap://proxy') {
          return { format: 'module', shortCircuit: true, source: proxySource };
        }
        return nextLoad(url, context);
      },
    });
  }
} catch {
  // ignore ESM hook setup failure if baileys is unused
}

process.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'stop') {
    try {
      const target = loadedBotModule && loadedBotModule.default ? loadedBotModule.default : loadedBotModule;
      if (target && typeof target.stopSession === 'function') {
        await target.stopSession(sessionKey);
      }
    } catch {}
    for (const s of trackedSockets) {
      try { s.end(undefined); } catch {}
    }
    process.exit(0);
  }
  if (msg.type === 'logout') {
    for (const s of trackedSockets) {
      try {
        if (typeof s.logout === 'function') await s.logout();
        else s.end(undefined);
      } catch {}
    }
    process.exit(0);
  }
});

(async () => {
  try {
    if (!entryRel || !fs.existsSync(entryAbs)) {
      sendEvent({ type: 'status', status: 'error', message: 'ملف تشغيل البوت غير موجود' });
      process.exit(1);
    }

    // Expose target phone number and method ('code' | 'qr') in standard CLI argv for node whatsapp.js scripts
    const cliArgs = [process.execPath, entryAbs];
    if (phoneNumber) cliArgs.push(phoneNumber);
    if (codeMode) cliArgs.push(codeMode);
    process.argv = cliArgs;

    const rawSource = fs.readFileSync(entryAbs, 'utf8');
    if (entryAbs.endsWith('.cjs') || (entryAbs.endsWith('.js') && isCjsSource(rawSource))) {
      loadedBotModule = loadWorkspaceCjsFile(entryAbs);
    } else {
      loadedBotModule = await import(pathToFileURL(entryAbs).href);
    }

    const exported =
      loadedBotModule && typeof loadedBotModule.createSession === 'function'
        ? loadedBotModule
        : loadedBotModule && loadedBotModule.default && typeof loadedBotModule.default === 'object'
          ? loadedBotModule.default
          : loadedBotModule;

    if (socketCreatedCount === 0 && baileysActivityCount === 0 && exported) {
      if (typeof exported.createSession === 'function') {
        await exported.createSession(sessionKey, phoneNumber, codeMode);
      } else if (typeof exported.startBot === 'function') {
        await exported.startBot({ userId, projectId, sessionId, sessionKey, phoneNumber, linkMethod, method: codeMode, authDir, sessionsDir });
      } else if (typeof exported.start === 'function') {
        await exported.start({ userId, projectId, sessionId, sessionKey, phoneNumber, linkMethod, method: codeMode, authDir, sessionsDir });
      } else if (typeof exported === 'function') {
        await exported({ userId, projectId, sessionId, sessionKey, phoneNumber, linkMethod, method: codeMode, authDir, sessionsDir });
      }
    }
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err || 'خطأ غير معروف');
    sendEvent({ type: 'log', level: 'error', message: errMsg });
    sendEvent({ type: 'status', status: 'error', message: errMsg });
    process.exit(1);
  }
})();
`;

const CONTAINER_INIT_PYTHON = `#!/usr/bin/env python3
import ctypes
import os
import resource
import signal
import socket
import subprocess
import sys

def main():
    priv_tmp = sys.argv[1]
    app_dir = sys.argv[2]
    container_uid = int(sys.argv[3])
    hostname = sys.argv[4]
    exec_bin = sys.argv[5]
    exec_args = sys.argv[6:]

    # Bind private per-container /tmp inside isolated mount namespace
    subprocess.check_call(["mount", "--bind", priv_tmp, "/tmp"])

    try:
        socket.sethostname(hostname)
    except Exception:
        pass

    # Resource caps per user bot container
    try:
        resource.setrlimit(resource.RLIMIT_FSIZE, (100 * 1024 * 1024, 100 * 1024 * 1024))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_NPROC, (128, 128))
    except Exception:
        pass
    try:
        resource.setrlimit(resource.RLIMIT_NOFILE, (2048, 2048))
    except Exception:
        pass

    os.setgid(container_uid)
    os.setuid(container_uid)

    # Bind parent death signal AFTER setuid so kernel retains PDEATHSIG across execv
    try:
        libc = ctypes.CDLL("libc.so.6")
        libc.prctl(1, signal.SIGKILL)
    except Exception:
        pass

    os.chdir(app_dir)
    os.execv(exec_bin, [exec_bin] + exec_args)

if __name__ == "__main__":
    main()
`;

function ensureBotRuntimeFiles(): void {
  fs.mkdirSync(BOT_RUNTIME_DIR, { recursive: true, mode: 0o755 });
  fs.writeFileSync(BOT_HOST_SCRIPT, BOT_HOST_CJS_SOURCE, { encoding: 'utf8', mode: 0o644 });
  fs.writeFileSync(CONTAINER_INIT_SCRIPT, CONTAINER_INIT_PYTHON, { encoding: 'utf8', mode: 0o755 });
}

function copyReleaseTree(srcRoot: string, dstRoot: string, skipNodeModules = false): void {
  fs.mkdirSync(dstRoot, { recursive: true, mode: 0o755 });
  for (const entry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (
      entry.name === '.git' ||
      entry.name === '__pycache__' ||
      entry.name === '.cache' ||
      entry.name === 'wa_auth' ||
      entry.name === 'sessions' ||
      entry.name === 'sandboxes' ||
      entry.name === 'data'
    ) {
      continue;
    }
    if (skipNodeModules && entry.name === 'node_modules') {
      continue;
    }
    const srcPath = path.join(srcRoot, entry.name);
    const dstPath = path.join(dstRoot, entry.name);
    if (entry.isDirectory()) {
      copyReleaseTree(srcPath, dstPath, false);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function chownTreeRecursive(target: string, uid: number, gid: number): void {
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  if (!isRoot || !fs.existsSync(target)) return;
  try {
    fs.chownSync(target, uid, gid);
    const st = fs.lstatSync(target);
    if (st.isDirectory()) {
      fs.chmodSync(target, 0o755);
      for (const ent of fs.readdirSync(target, { withFileTypes: true })) {
        if (!ent.isSymbolicLink()) {
          chownTreeRecursive(path.join(target, ent.name), uid, gid);
        }
      }
    }
  } catch {
    // ignore constrained filesystem permission errors
  }
}

export function getPublishedReleaseDir(projectId: number): string {
  return path.join(PUBLISHED_RELEASES_DIR, `project_${projectId}`);
}

export function publishProjectRelease(projectId: number, workspaceDir: string): string {
  const srcDir = path.resolve(WORKSPACES_DIR, workspaceDir);
  if (!srcDir.startsWith(WORKSPACES_DIR + path.sep) || !fs.existsSync(srcDir)) {
    throw new Error('مجلد كود المشروع غير موجود');
  }

  fs.mkdirSync(PUBLISHED_RELEASES_DIR, { recursive: true, mode: 0o700 });
  const targetReleaseDir = getPublishedReleaseDir(projectId);
  const stagingDir = path.join(PUBLISHED_RELEASES_DIR, `.staging_${projectId}_${Date.now()}`);

  copyReleaseTree(srcDir, stagingDir);
  if (fs.existsSync(targetReleaseDir)) {
    fs.rmSync(targetReleaseDir, { recursive: true, force: true });
  }
  fs.renameSync(stagingDir, targetReleaseDir);

  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  if (isRoot) {
    try {
      fs.chmodSync(PUBLISHED_RELEASES_DIR, 0o700);
    } catch {
      // ignore
    }
  }
  return targetReleaseDir;
}

export function removePublishedProjectRelease(projectId: number): void {
  const targetReleaseDir = getPublishedReleaseDir(projectId);
  if (targetReleaseDir.startsWith(PUBLISHED_RELEASES_DIR + path.sep) && fs.existsSync(targetReleaseDir)) {
    fs.rmSync(targetReleaseDir, { recursive: true, force: true });
  }
}

export function syncMissingPublishedReleases(): void {
  try {
    const published = db
      .prepare("SELECT id, workspace_dir FROM projects WHERE status = 'published' AND is_active = 1")
      .all() as Array<{ id: number; workspace_dir: string }>;
    for (const proj of published) {
      const releaseDir = getPublishedReleaseDir(proj.id);
      if (!fs.existsSync(releaseDir) && proj.workspace_dir) {
        const wsDir = path.resolve(WORKSPACES_DIR, proj.workspace_dir);
        if (wsDir.startsWith(WORKSPACES_DIR + path.sep) && fs.existsSync(wsDir)) {
          publishProjectRelease(proj.id, proj.workspace_dir);
        }
      }
    }
  } catch {
    // ignore startup snapshot errors
  }
}

function createUserNotification(
  userId: number,
  title: string,
  body: string,
  type = 'whatsapp',
  linkUrl = '/whatsapp'
): void {
  db.prepare(
    'INSERT INTO notifications (user_id, title, body, type, link_url) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, title, body, type, linkUrl);
}

function clearSessionTimer(sessionId: number): void {
  const existing = pendingTimers.get(sessionId);
  if (existing) {
    clearTimeout(existing);
    pendingTimers.delete(sessionId);
  }
}

function clearAutoRestartTimer(sessionId: number): void {
  const existing = autoRestartTimers.get(sessionId);
  if (existing) {
    clearTimeout(existing);
    autoRestartTimers.delete(sessionId);
  }
}

export function appendSessionLog(
  sessionId: number,
  level: 'info' | 'warn' | 'error',
  message: string
): void {
  try {
    const row = db
      .prepare('SELECT user_id, error_logs_json FROM whatsapp_sessions WHERE id = ?')
      .get(sessionId) as { user_id?: number; error_logs_json?: string } | undefined;
    let logs: WhatsAppBotLogEntry[] = [];
    if (row?.error_logs_json) {
      const parsed = JSON.parse(row.error_logs_json);
      if (Array.isArray(parsed)) logs = parsed;
    }
    logs.push({
      time: new Date().toISOString(),
      level,
      message: message.slice(0, 500),
    });
    if (logs.length > 50) {
      logs = logs.slice(-50);
    }
    db.prepare('UPDATE whatsapp_sessions SET error_logs_json = ? WHERE id = ?').run(
      JSON.stringify(logs),
      sessionId
    );
    if (row?.user_id) {
      notifyUserSessionUpdate(Number(row.user_id), sessionId);
    }
  } catch {
    // ignore log append failure
  }
}

function prepareUserSandboxContainer(
  userId: number,
  projectId: number,
  sessionId: number,
  releaseDir: string,
  freshLink: boolean,
  projectBotCode?: string
): {
  containerUid: number;
  hostname: string;
  sessionKey: string;
  sessionSandboxDir: string;
  appDir: string;
  privTmpDir: string;
  authFullDir: string;
  sessionsRootDir: string;
  projectSessionsDir: string;
} {
  const containerUid = computeContainerUid(userId);
  const hostname = computeContainerHostname(userId, sessionId);
  const sessionKey = buildIsolatedSessionKey(userId, projectId);
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

  // 1. Per-user & per-session isolated sandbox container root
  const userSandboxRoot = path.join(SANDBOXES_DIR, `user_${userId}`);
  const sessionSandboxDir = path.join(userSandboxRoot, `session_${sessionId}`);
  const appDir = path.join(sessionSandboxDir, 'app');
  const privTmpDir = path.join(sessionSandboxDir, 'tmp');

  // 2. Per-user & per-project isolated WhatsApp credentials & sessions dirs
  const userAuthRoot = path.join(WA_AUTH_DIR, `user_${userId}`);
  const authFullDir = path.join(userAuthRoot, `session_${sessionId}`);
  const sessionsRootDir = path.join(appDir, 'sessions');
  const projectSessionsDir = path.join(sessionsRootDir, sessionKey);

  fs.mkdirSync(userSandboxRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(sessionSandboxDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(privTmpDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(userAuthRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(authFullDir, { recursive: true, mode: 0o700 });

  if (freshLink) {
    if (fs.existsSync(appDir)) {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
    for (const file of fs.readdirSync(authFullDir)) {
      fs.rmSync(path.join(authFullDir, file), { recursive: true, force: true });
    }
  }

  for (const tmpEntry of fs.readdirSync(privTmpDir)) {
    fs.rmSync(path.join(privTmpDir, tmpEntry), { recursive: true, force: true });
  }

  // Copy/sync the exact published release code into this user's private container app directory
  copyReleaseTree(releaseDir, appDir);

  // Guarantee per-project bot_code is materialized inside this user's private container
  if (projectBotCode && projectBotCode.trim()) {
    fs.writeFileSync(path.join(appDir, 'whatsapp.js'), projectBotCode, 'utf8');
  }

  // Pre-create isolated per-user-per-project sessions/<userId>_<projectId> directory inside the sandbox
  fs.mkdirSync(projectSessionsDir, { recursive: true, mode: 0o700 });

  if (isRoot) {
    try {
      fs.chmodSync(SANDBOXES_DIR, 0o711);
      fs.chmodSync(WA_AUTH_DIR, 0o711);

      fs.chownSync(userSandboxRoot, containerUid, containerUid);
      fs.chmodSync(userSandboxRoot, 0o700);
      fs.chownSync(sessionSandboxDir, containerUid, containerUid);
      fs.chmodSync(sessionSandboxDir, 0o700);
      fs.chownSync(privTmpDir, containerUid, containerUid);
      fs.chmodSync(privTmpDir, 0o700);
      chownTreeRecursive(appDir, containerUid, containerUid);

      fs.chownSync(userAuthRoot, containerUid, containerUid);
      fs.chmodSync(userAuthRoot, 0o700);
      chownTreeRecursive(authFullDir, containerUid, containerUid);
      fs.chmodSync(authFullDir, 0o700);
    } catch {
      // ignore constrained filesystem permission errors
    }
  }

  return {
    containerUid,
    hostname,
    sessionKey,
    sessionSandboxDir,
    appDir,
    privTmpDir,
    authFullDir,
    sessionsRootDir,
    projectSessionsDir,
  };
}

function credsDirHasRegisteredSession(baseDir: string): boolean {
  const plainCredsPath = path.join(baseDir, 'creds.json');
  if (fs.existsSync(plainCredsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(plainCredsPath, 'utf8')) as {
        registered?: boolean;
        me?: { id?: string };
      };
      if (parsed?.registered && parsed?.me?.id) return true;
    } catch {
      // ignore invalid json
    }
  }

  const encCredsPath = path.join(baseDir, 'creds.json.enc');
  if (!fs.existsSync(encCredsPath)) return false;
  try {
    const encrypted = fs.readFileSync(encCredsPath, 'utf8');
    const decrypted = decryptServerValue(encrypted);
    if (!decrypted) return false;
    const parsed = JSON.parse(decrypted) as { registered?: boolean; me?: { id?: string } };
    return Boolean(parsed?.registered && parsed?.me?.id);
  } catch {
    return false;
  }
}

export function hasEncryptedSessionCreds(userId: number, sessionId: number): boolean {
  const baseDir = path.join(WA_AUTH_DIR, `user_${userId}`, `session_${sessionId}`);
  if (credsDirHasRegisteredSession(baseDir)) return true;

  const sandboxSessionsRoot = path.join(
    SANDBOXES_DIR,
    `user_${userId}`,
    `session_${sessionId}`,
    'app',
    'sessions'
  );
  if (fs.existsSync(sandboxSessionsRoot)) {
    try {
      if (credsDirHasRegisteredSession(sandboxSessionsRoot)) return true;
      for (const entry of fs.readdirSync(sandboxSessionsRoot, { withFileTypes: true })) {
        if (entry.isDirectory() && credsDirHasRegisteredSession(path.join(sandboxSessionsRoot, entry.name))) {
          return true;
        }
      }
    } catch {
      // ignore unreadable sandbox sessions dir
    }
  }
  return false;
}

export function isBotSessionProcessAlive(sessionId: number): boolean {
  const proc = activeBotProcesses.get(sessionId);
  return Boolean(proc && proc.exitCode === null && !proc.killed);
}

function killChildProcess(proc: ChildProcess | undefined): void {
  if (!proc) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    // ignore
  }
  setTimeout(() => {
    try {
      if (proc.exitCode === null && !proc.killed) {
        proc.kill('SIGKILL');
      }
    } catch {
      // ignore
    }
  }, 1200);
}

export async function stopBotSessionsForProject(
  projectId: number,
  reason = 'تم إيقاف البوت لعدم نشر المشروع أو إيقافه'
): Promise<void> {
  const rows = db
    .prepare('SELECT id, user_id, status FROM whatsapp_sessions WHERE project_id = ?')
    .all(projectId) as Array<{ id: number; user_id: number; status: string }>;

  for (const row of rows) {
    clearSessionTimer(row.id);
    const proc = activeBotProcesses.get(row.id);
    if (proc) {
      manualStopSet.add(row.id);
      try {
        proc.send?.({ type: 'stop' });
      } catch {
        // ignore
      }
      killChildProcess(proc);
      activeBotProcesses.delete(row.id);
    }
    if (row.status !== 'stopped') {
      db.prepare(
        `UPDATE whatsapp_sessions
         SET status = 'disconnected', pairing_code = '', qr_data_url = '', status_message = 'البوت غير متصل', expires_at = NULL, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?`
      ).run(row.id, row.user_id);
      appendSessionLog(row.id, 'warn', reason);
    }
  }
}

export function reconcileUserWhatsAppSessions(userId: number): void {
  const rows = db
    .prepare(
      `SELECT ws.id, ws.status, ws.pairing_code, ws.qr_data_url, ws.expires_at, p.status AS project_status, p.is_active AS project_active
       FROM whatsapp_sessions ws
       JOIN projects p ON p.id = ws.project_id
       WHERE ws.user_id = ?`
    )
    .all(userId) as Array<{
    id: number;
    status: string;
    pairing_code: string;
    qr_data_url: string;
    expires_at: string | null;
    project_status: string;
    project_active: number;
  }>;

  const liveStates = new Set([
    'generating_code',
    'connecting',
    'awaiting_pairing',
    'awaiting_qr',
    'connected',
    'reconnecting',
  ]);

  const nowMs = Date.now();
  for (const row of rows) {
    const projectPublished = row.project_status === 'published' && Number(row.project_active) === 1;
    const alive = isBotSessionProcessAlive(row.id) || autoRestartTimers.has(row.id);

    // Preserve active emitted pairing/QR codes from stateless CLI scripts until expiry while project is published
    const isAwaitingCode =
      (row.status === 'awaiting_pairing' && Boolean(row.pairing_code)) ||
      (row.status === 'awaiting_qr' && Boolean(row.qr_data_url));
    const notExpired = !row.expires_at || new Date(row.expires_at).getTime() > nowMs;

    if (isAwaitingCode && projectPublished) {
      if (!notExpired) {
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'expired', pairing_code = '', qr_data_url = '', status_message = 'انتهت صلاحية كود الربط. يمكنك طلب كود جديد.', updated_at = datetime('now')
           WHERE id = ?`
        ).run(row.id);
      }
      continue;
    }

    if (liveStates.has(row.status) && (!projectPublished || !alive)) {
      if (alive) {
        const proc = activeBotProcesses.get(row.id);
        manualStopSet.add(row.id);
        killChildProcess(proc);
        activeBotProcesses.delete(row.id);
      }
      db.prepare(
        `UPDATE whatsapp_sessions
         SET status = 'disconnected', pairing_code = '', qr_data_url = '', status_message = 'البوت غير متصل', expires_at = NULL, updated_at = datetime('now')
         WHERE id = ?`
      ).run(row.id);
    } else if ((!projectPublished || row.status === 'disconnected') && (row.pairing_code || row.qr_data_url)) {
      db.prepare(
        `UPDATE whatsapp_sessions
         SET status = 'disconnected', pairing_code = '', qr_data_url = '', status_message = 'البوت غير متصل', expires_at = NULL, updated_at = datetime('now')
         WHERE id = ?`
      ).run(row.id);
    }
  }
}

export function restorePersistentWhatsAppBots(): void {
  try {
    const rows = db
      .prepare(
        `SELECT ws.id, ws.user_id, ws.project_id, ws.phone_number, ws.link_method, ws.status
         FROM whatsapp_sessions ws
         JOIN projects p ON p.id = ws.project_id
         WHERE ws.status IN ('connected', 'reconnecting')
           AND p.status = 'published'
           AND p.is_active = 1`
      )
      .all() as Array<{
      id: number;
      user_id: number;
      project_id: number;
      phone_number: string;
      link_method: 'pairing' | 'qr';
      status: string;
    }>;

    for (const row of rows) {
      if (!hasEncryptedSessionCreds(row.user_id, row.id)) {
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'disconnected', status_message = 'البوت غير متصل', updated_at = datetime('now')
           WHERE id = ?`
        ).run(row.id);
        continue;
      }
      startWhatsAppLinkSession({
        sessionId: row.id,
        userId: row.user_id,
        projectId: row.project_id,
        method: row.link_method === 'qr' ? 'qr' : 'pairing',
        phoneDigits: row.phone_number || '',
        freshLink: false,
        initialStatus: 'reconnecting',
      }).catch(() => {
        // ignore startup resume errors; session logs record details
      });
    }
  } catch {
    // ignore startup restore errors
  }
}

function collectReleaseEntryCandidates(releaseDir: string): {
  files: Array<{ path: string; content?: string }>;
  packageMain?: string;
} {
  let packageMain: string | undefined;
  const pkgPath = path.join(releaseDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { main?: string };
      if (typeof parsed.main === 'string' && parsed.main.trim()) {
        packageMain = parsed.main.trim();
      }
    } catch {
      // ignore invalid package.json
    }
  }

  const candidatePaths = new Set<string>([
    ...(packageMain ? [packageMain.replace(/^\.\/+/, '')] : []),
    'whatsapp.js',
    'whatsapp.mjs',
    'whatsapp.cjs',
    'bot.js',
    'bot.mjs',
    'bot.cjs',
    'src/whatsapp.js',
    'src/bot.js',
    'index.js',
    'index.mjs',
    'index.cjs',
    'src/index.js',
    'engine.js',
    'main.js',
    'server.js',
    'app.js',
    'whatsapp.py',
    'bot.py',
    'main.py',
    'app.py',
    'src/main.py',
  ]);

  const files: Array<{ path: string; content?: string }> = [];
  for (const rel of candidatePaths) {
    const abs = path.resolve(releaseDir, rel);
    if (!abs.startsWith(releaseDir + path.sep) || !fs.existsSync(abs)) continue;
    try {
      const st = fs.statSync(abs);
      if (st.isFile()) {
        const content = fs.readFileSync(abs, 'utf8').slice(0, 65536);
        files.push({ path: rel, content });
      }
    } catch {
      // ignore unreadable file
    }
  }

  return { files, packageMain };
}

function markSessionDisconnected(
  sessionId: number,
  userId: number,
  reason?: string
): { status: 'disconnected'; statusMessage: string } {
  const offline = buildOfflineBotStatus(reason);
  db.prepare(
    `UPDATE whatsapp_sessions
     SET status = 'disconnected', pairing_code = '', qr_data_url = '', status_message = ?, expires_at = NULL, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(offline.statusMessage || 'البوت غير متصل', sessionId, userId);
  return {
    status: 'disconnected',
    statusMessage: offline.statusMessage || 'البوت غير متصل',
  };
}

export async function startWhatsAppLinkSession(params: {
  sessionId: number;
  userId: number;
  projectId: number;
  method: 'pairing' | 'qr';
  phoneDigits?: string;
  freshLink?: boolean;
  initialStatus?: 'generating_code' | 'reconnecting';
}): Promise<{
  status: string;
  pairingCode?: string;
  qrDataUrl?: string;
  statusMessage: string;
}> {
  const {
    sessionId,
    userId,
    projectId,
    method,
    phoneDigits = '',
    freshLink = false,
    initialStatus = 'generating_code',
  } = params;

  manualStopSet.delete(sessionId);
  clearSessionTimer(sessionId);
  clearAutoRestartTimer(sessionId);

  const existingProc = activeBotProcesses.get(sessionId);
  if (existingProc) {
    supersededProcesses.add(existingProc);
    try {
      existingProc.send?.({ type: 'stop' });
    } catch {
      // ignore
    }
    killChildProcess(existingProc);
    activeBotProcesses.delete(sessionId);
  }

  const projectRow = db
    .prepare('SELECT id, title, bot_name, status, is_active, workspace_dir, bot_code FROM projects WHERE id = ?')
    .get(projectId) as
    | {
        id: number;
        title: string;
        bot_name: string;
        status: string;
        is_active: number;
        workspace_dir: string;
        bot_code?: string;
      }
    | undefined;

  if (!projectRow || projectRow.status !== 'published' || Number(projectRow.is_active) === 0) {
    const offline = markSessionDisconnected(sessionId, userId);
    appendSessionLog(sessionId, 'warn', 'تعذر التشغيل: المشروع غير منشور أو غير مفعل حالياً.');
    notifyUserSessionUpdate(userId, sessionId);
    return offline;
  }

  let releaseDir = getPublishedReleaseDir(projectId);
  if (!fs.existsSync(releaseDir)) {
    const wsPath = path.resolve(WORKSPACES_DIR, projectRow.workspace_dir);
    if (wsPath.startsWith(WORKSPACES_DIR + path.sep) && fs.existsSync(wsPath)) {
      if (projectRow.bot_code && projectRow.bot_code.trim() && !fs.existsSync(path.join(wsPath, 'whatsapp.js'))) {
        fs.writeFileSync(path.join(wsPath, 'whatsapp.js'), projectRow.bot_code, 'utf8');
      }
      releaseDir = publishProjectRelease(projectId, projectRow.workspace_dir);
    } else if (projectRow.bot_code && projectRow.bot_code.trim()) {
      fs.mkdirSync(releaseDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(releaseDir, 'whatsapp.js'), projectRow.bot_code, 'utf8');
    } else {
      const offline = markSessionDisconnected(sessionId, userId);
      appendSessionLog(sessionId, 'error', 'تعذر التشغيل: نسخة المشروع المنشورة غير موجودة.');
      notifyUserSessionUpdate(userId, sessionId);
      return offline;
    }
  } else if (projectRow.bot_code && projectRow.bot_code.trim()) {
    const releaseBotPath = path.join(releaseDir, 'whatsapp.js');
    const existingBot = fs.existsSync(releaseBotPath) ? fs.readFileSync(releaseBotPath, 'utf8') : '';
    if (existingBot !== projectRow.bot_code) {
      fs.writeFileSync(releaseBotPath, projectRow.bot_code, 'utf8');
    }
  }

  const { files, packageMain } = collectReleaseEntryCandidates(releaseDir);
  const entryFile = resolvePublishedBotEntry(files, packageMain);
  if (!entryFile) {
    const offline = markSessionDisconnected(sessionId, userId);
    appendSessionLog(sessionId, 'error', 'لم يتم العثور على ملف تشغيل صالح داخل النسخة المنشورة.');
    notifyUserSessionUpdate(userId, sessionId);
    return offline;
  }

  const sandbox = prepareUserSandboxContainer(
    userId,
    projectId,
    sessionId,
    releaseDir,
    freshLink,
    projectRow.bot_code
  );

  const sessRow = db
    .prepare('SELECT commands_json FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId) as { commands_json?: string } | undefined;

  db.prepare(
    `UPDATE whatsapp_sessions
     SET status = ?, pairing_code = '', qr_data_url = '', status_message = ?, expires_at = NULL, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(
    initialStatus,
    initialStatus === 'reconnecting'
      ? 'جاري إعادة تشغيل الحاوية المعزولة للبوت المنشور...'
      : 'جاري تشغيل الكود المنشور داخل حاوية معزولة وطلب الربط...',
    sessionId,
    userId
  );
  notifyUserSessionUpdate(userId, sessionId);

  const codeMode = toSandboxMethodMode(method);
  const isPython = entryFile.toLowerCase().endsWith('.py');
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const hasUnshare = isRoot && fs.existsSync('/usr/bin/unshare');

  appendSessionLog(
    sessionId,
    'info',
    `[Sandbox] تشغيل (${entryFile}) للمشروع #${projectId} في حاوية معزولة (${hasUnshare ? `UID:${sandbox.containerUid} · sessions/${sandbox.sessionKey}` : `sessions/${sandbox.sessionKey}`}) بوضع ${codeMode === 'code' ? 'Pairing Code (METHOD=code)' : 'QR Code (METHOD=qr)'}.`
  );

  ensureBotRuntimeFiles();
  const appNodeModules = path.resolve(process.cwd(), 'node_modules');
  const wsNodeModules = path.join(sandbox.appDir, 'node_modules');

  const childEnv: Record<string, string> = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: sandbox.sessionSandboxDir,
    TMPDIR: '/tmp',
    NODE_ENV: 'production',
    NODE_PATH: `${wsNodeModules}:${appNodeModules}`,
    APP_NODE_MODULES: appNodeModules,
    PYTHONUNBUFFERED: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    SESSION_ID: String(sessionId),
    WA_SESSION_ID: String(sessionId),
    USER_ID: String(userId),
    WA_USER_ID: String(userId),
    PROJECT_ID: String(projectId),
    WA_PROJECT_ID: String(projectId),
    SESSION_KEY: sandbox.sessionKey,
    WA_SESSION_KEY: sandbox.sessionKey,
    WA_BOT_NAME: String(projectRow.bot_name || ''),
    WA_PHONE_NUMBER: phoneDigits,
    PHONE_NUMBER: phoneDigits,
    METHOD: codeMode,
    WA_METHOD: codeMode,
    WA_CODE_MODE: codeMode,
    WA_LINK_METHOD: method,
    WA_AUTH_DIR: sandbox.authFullDir,
    SESSIONS_DIR: sandbox.sessionsRootDir,
    WA_SESSIONS_DIR: sandbox.projectSessionsDir,
    WA_ENTRY_FILE: entryFile,
    WA_COMMANDS_JSON: String(sessRow?.commands_json || '[]'),
  };

  const execBin = isPython ? '/usr/bin/python3' : process.execPath;
  const execArgs = isPython
    ? [entryFile, ...(phoneDigits ? [phoneDigits] : []), codeMode]
    : [BOT_HOST_SCRIPT, ...(phoneDigits ? [phoneDigits] : []), codeMode];

  const child = hasUnshare
    ? spawn(
        '/usr/bin/unshare',
        [
          '--mount',
          '--ipc',
          '--uts',
          '--pid',
          '--fork',
          '--mount-proc',
          '--kill-child=SIGKILL',
          '/usr/bin/python3',
          CONTAINER_INIT_SCRIPT,
          sandbox.privTmpDir,
          sandbox.appDir,
          String(sandbox.containerUid),
          sandbox.hostname,
          execBin,
          ...execArgs,
        ],
        {
          cwd: sandbox.appDir,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
          env: childEnv,
        }
      )
    : spawn(execBin, execArgs, {
        cwd: sandbox.appDir,
        shell: false,
        stdio: isPython ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', 'ipc'],
        env: childEnv,
      });

  activeBotProcesses.set(sessionId, child);

  return await new Promise((resolve) => {
    let settled = false;
    let emittedCodeOrConnected = false;
    let stderrTail = '';
    let applyQueue: Promise<void> = Promise.resolve();

    const finish = (payload: {
      status: string;
      pairingCode?: string;
      qrDataUrl?: string;
      statusMessage: string;
    }) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    const applyPatch = async (patch: BotSessionPatch) => {
      if (patch.status === 'awaiting_pairing' && patch.pairingCode) {
        emittedCodeOrConnected = true;
        const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'awaiting_pairing', pairing_code = ?, qr_data_url = '', status_message = ?, expires_at = ?, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(patch.pairingCode, patch.statusMessage || '', expiresAt, sessionId, userId);
        appendSessionLog(sessionId, 'info', 'استقبل الموقع كود الربط من الحاوية المعزولة للبوت.');
        notifyUserSessionUpdate(userId, sessionId);
        clearSessionTimer(sessionId);

        const expiryTimer = setTimeout(() => {
          const current = db
            .prepare('SELECT status FROM whatsapp_sessions WHERE id = ?')
            .get(sessionId) as { status: string } | undefined;
          if (current && current.status === 'awaiting_pairing') {
            db.prepare(
              `UPDATE whatsapp_sessions
               SET status = 'expired', pairing_code = '', status_message = 'انتهت صلاحية كود الربط. يمكنك طلب كود جديد.', updated_at = datetime('now')
               WHERE id = ?`
            ).run(sessionId);
            appendSessionLog(sessionId, 'warn', 'انتهت صلاحية كود الربط قبل إتمام الربط.');
            notifyUserSessionUpdate(userId, sessionId);
          }
        }, 3 * 60 * 1000);
        pendingTimers.set(sessionId, expiryTimer);

        finish({
          status: 'awaiting_pairing',
          pairingCode: patch.pairingCode,
          statusMessage: patch.statusMessage || '',
        });
        return;
      }

      if (patch.status === 'awaiting_qr' && patch.rawQr) {
        emittedCodeOrConnected = true;
        let qrDataUrl = patch.rawQr;
        if (!qrDataUrl.startsWith('data:image/')) {
          qrDataUrl = await QRCode.toDataURL(qrDataUrl, { width: 280, margin: 2 });
        }
        const expiresAt = new Date(Date.now() + 90 * 1000).toISOString();
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'awaiting_qr', qr_data_url = ?, pairing_code = '', status_message = ?, expires_at = ?, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(qrDataUrl, patch.statusMessage || '', expiresAt, sessionId, userId);
        appendSessionLog(sessionId, 'info', 'استقبل الموقع رمز QR من الحاوية المعزولة للبوت.');
        notifyUserSessionUpdate(userId, sessionId);
        clearSessionTimer(sessionId);
        finish({
          status: 'awaiting_qr',
          qrDataUrl,
          statusMessage: patch.statusMessage || '',
        });
        return;
      }

      if (patch.status === 'connected') {
        emittedCodeOrConnected = true;
        clearSessionTimer(sessionId);
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'connected', pairing_code = '', qr_data_url = '', status_message = ?, last_connected_at = datetime('now'), expires_at = NULL, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(patch.statusMessage || 'متصل بنجاح ويعمل البوت الآن', sessionId, userId);
        appendSessionLog(sessionId, 'info', 'اتصل البوت بنجاح داخل حاويته المعزولة وبدأ تنفيذ أوامره.');
        createUserNotification(
          userId,
          'تم ربط واتساب بنجاح',
          `أصبح حسابك متصلاً الآن مع بوت ${projectRow.bot_name || 'واتساب'}.`
        );
        notifyUserSessionUpdate(userId, sessionId);
        finish({
          status: 'connected',
          statusMessage: patch.statusMessage || 'متصل بنجاح ويعمل البوت الآن',
        });
        return;
      }

      if (patch.status === 'reconnecting') {
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'reconnecting', pairing_code = '', qr_data_url = '', status_message = ?, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(patch.statusMessage || 'جاري إعادة الاتصال بخادم واتساب...', sessionId, userId);
        notifyUserSessionUpdate(userId, sessionId);
        return;
      }

      if (patch.status === 'stopped') {
        clearSessionTimer(sessionId);
        db.prepare(
          `UPDATE whatsapp_sessions
           SET status = 'stopped', pairing_code = '', qr_data_url = '', status_message = ?, expires_at = NULL, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`
        ).run(patch.statusMessage || 'تم إيقاف البوت بناءً على طلبك', sessionId, userId);
        notifyUserSessionUpdate(userId, sessionId);
        finish({
          status: 'stopped',
          statusMessage: patch.statusMessage || 'تم إيقاف البوت بناءً على طلبك',
        });
        return;
      }

      if (patch.status === 'disconnected' || patch.status === 'error') {
        clearSessionTimer(sessionId);
        const offline = markSessionDisconnected(sessionId, userId);
        appendSessionLog(sessionId, 'error', patch.statusMessage || 'البوت غير متصل');
        notifyUserSessionUpdate(userId, sessionId);
        finish(offline);
      }
    };

    const handleEvent = (ev: BotIpcEvent) => {
      if (ev.type === 'log') {
        appendSessionLog(sessionId, ev.level || 'info', ev.message);
        return;
      }
      const patch = mapBotIpcEventToSessionUpdate(ev, method);
      if (patch) {
        applyQueue = applyQueue.then(() => applyPatch(patch)).catch(() => {});
      }
    };

    child.on('message', (rawMsg) => {
      if (!rawMsg || typeof rawMsg !== 'object') return;
      handleEvent(rawMsg as BotIpcEvent);
    });

    let stdoutBuffer = '';
    const processStdoutLines = (rawLines: string[]) => {
      for (const line of rawLines) {
        const parsed = parseBotStdoutLine(line);
        if (parsed) {
          handleEvent(parsed);
        } else if (line.trim()) {
          appendSessionLog(sessionId, 'info', line.trim());
        }
      }
    };

    child.stdout?.on('data', (chunk) => {
      stdoutBuffer += String(chunk);
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';
      if (lines.length > 0) {
        processStdoutLines(lines);
      }
      // Flush immediately if stdout chunk contains a complete PAIRING_CODE / QR_CODE / STATUS line without trailing newline
      const trimmedTail = stdoutBuffer.replace(/\u001b\[[0-9;]*m/g, '').trim();
      if (
        trimmedTail &&
        /^(?:\[[^\]]*\]\s*)?(?:(?:PAIRING_CODE|PAIRING CODE)\s*:\s*[A-Za-z0-9-]{4,24}|(?:QR_CODE|QR CODE)\s*:\s*\S+|(?:WA_STATUS|STATUS)\s*:\s*[A-Za-z0-9_-]+)$/i.test(
          trimmedTail
        )
      ) {
        const parsedTail = parseBotStdoutLine(trimmedTail);
        if (parsedTail) {
          stdoutBuffer = '';
          handleEvent(parsedTail);
        }
      }
    });

    child.stdout?.on('end', () => {
      if (stdoutBuffer.trim()) {
        processStdoutLines([stdoutBuffer]);
        stdoutBuffer = '';
      }
    });

    child.stderr?.on('data', (chunk) => {
      const txt = String(chunk).trim();
      if (txt) {
        stderrTail = (stderrTail + '\n' + txt).slice(-600);
        appendSessionLog(sessionId, 'error', txt);
      }
    });

    const timeoutHandle = setTimeout(() => {
      if (!settled && !emittedCodeOrConnected) {
        clearSessionTimer(sessionId);
        manualStopSet.add(sessionId);
        killChildProcess(child);
        activeBotProcesses.delete(sessionId);
        const offline = markSessionDisconnected(sessionId, userId);
        appendSessionLog(sessionId, 'warn', 'لم يرسل البوت داخل الحاوية كود الربط أو حالة الاتصال خلال المهلة.');
        notifyUserSessionUpdate(userId, sessionId);
        finish(offline);
      }
    }, 25000);
    pendingTimers.set(sessionId, timeoutHandle);

    child.on('error', (err) => {
      clearSessionTimer(sessionId);
      activeBotProcesses.delete(sessionId);
      const offline = markSessionDisconnected(sessionId, userId);
      appendSessionLog(sessionId, 'error', `تعذر تشغيل الحاوية المعزولة: ${err.message}`);
      notifyUserSessionUpdate(userId, sessionId);
      finish(offline);
    });

    child.on('exit', async (code, signal) => {
      if (stdoutBuffer.trim()) {
        processStdoutLines([stdoutBuffer]);
        stdoutBuffer = '';
      }
      await applyQueue;

      if (activeBotProcesses.get(sessionId) === child) {
        activeBotProcesses.delete(sessionId);
      }
      clearSessionTimer(sessionId);

      if (supersededProcesses.has(child)) {
        return;
      }

      if (manualStopSet.has(sessionId)) {
        manualStopSet.delete(sessionId);
        if (!settled) {
          finish({ status: 'stopped', statusMessage: 'تم إيقاف البوت بناءً على طلبك' });
        }
        return;
      }

      const currentRow = db
        .prepare('SELECT status, pairing_code, qr_data_url, status_message FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
        .get(sessionId, userId) as
        | { status: string; pairing_code: string; qr_data_url: string; status_message: string }
        | undefined;

      // Keep pairing / QR code displayed if CLI script printed code & exited cleanly (code 0)
      if (currentRow && shouldPreserveAwaitingCodeOnExit(currentRow.status, code, false)) {
        appendSessionLog(sessionId, 'info', 'اكتمل إرسال كود الربط من الحاوية المعزولة وبانتظار تأكيد الربط من واتساب.');
        notifyUserSessionUpdate(userId, sessionId);
        if (!settled) {
          finish({
            status: currentRow.status,
            pairingCode: currentRow.pairing_code || undefined,
            qrDataUrl: currentRow.qr_data_url || undefined,
            statusMessage: currentRow.status_message,
          });
        }
        return;
      }

      // Automatic permanent reconnect if an already-linked session drops unexpectedly
      const freshProj = db
        .prepare('SELECT status, is_active FROM projects WHERE id = ?')
        .get(projectId) as { status: string; is_active: number } | undefined;
      if (
        currentRow?.status === 'connected' &&
        freshProj?.status === 'published' &&
        Number(freshProj.is_active) === 1 &&
        hasEncryptedSessionCreds(userId, sessionId)
      ) {
        appendSessionLog(sessionId, 'warn', 'انقطع اتصال الحاوية، جاري إعادة تشغيل البوت تلقائياً...');
        db.prepare(
          `UPDATE whatsapp_sessions SET status = 'reconnecting', status_message = 'جاري إعادة الاتصال تلقائياً...', updated_at = datetime('now') WHERE id = ? AND user_id = ?`
        ).run(sessionId, userId);
        notifyUserSessionUpdate(userId, sessionId);
        const restartTimer = setTimeout(() => {
          autoRestartTimers.delete(sessionId);
          startWhatsAppLinkSession({
            sessionId,
            userId,
            projectId,
            method,
            phoneDigits,
            freshLink: false,
            initialStatus: 'reconnecting',
          }).catch(() => {});
        }, 3000);
        autoRestartTimers.set(sessionId, restartTimer);
        return;
      }

      const offline = markSessionDisconnected(sessionId, userId);
      appendSessionLog(
        sessionId,
        code && code !== 0 ? 'error' : 'warn',
        `توقفت الحاوية المعزولة (code: ${code ?? 'null'}, signal: ${signal ?? 'none'})${stderrTail ? ` — ${stderrTail.slice(-180)}` : ''}`
      );
      notifyUserSessionUpdate(userId, sessionId);
      if (!settled) {
        finish(offline);
      }
    });
  });
}

export async function stopWhatsAppBotSession(sessionId: number, userId: number): Promise<void> {
  manualStopSet.add(sessionId);
  clearSessionTimer(sessionId);
  clearAutoRestartTimer(sessionId);
  const proc = activeBotProcesses.get(sessionId);
  if (proc) {
    try {
      proc.send?.({ type: 'stop' });
    } catch {
      // ignore
    }
    killChildProcess(proc);
    activeBotProcesses.delete(sessionId);
  }
  db.prepare(
    `UPDATE whatsapp_sessions
     SET status = 'stopped', pairing_code = '', qr_data_url = '', status_message = 'تم إيقاف البوت مؤقتاً مع حفظ الجلسة المعزولة', expires_at = NULL, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(sessionId, userId);
  appendSessionLog(sessionId, 'info', 'تم إيقاف الحاوية المعزولة يدوياً من لوحة التحكم.');
  notifyUserSessionUpdate(userId, sessionId);
}

export async function disconnectWhatsAppSession(sessionId: number, userId: number): Promise<void> {
  manualStopSet.add(sessionId);
  clearSessionTimer(sessionId);
  clearAutoRestartTimer(sessionId);
  const proc = activeBotProcesses.get(sessionId);
  if (proc) {
    try {
      proc.send?.({ type: 'logout' });
    } catch {
      // ignore
    }
    killChildProcess(proc);
    activeBotProcesses.delete(sessionId);
  }

  const row = db
    .prepare('SELECT auth_dir FROM whatsapp_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, userId) as { auth_dir: string } | undefined;

  if (row?.auth_dir) {
    const targetAuthDir = path.resolve(WA_AUTH_DIR, row.auth_dir);
    if (targetAuthDir.startsWith(WA_AUTH_DIR + path.sep) && fs.existsSync(targetAuthDir)) {
      fs.rmSync(targetAuthDir, { recursive: true, force: true });
    }
  }

  // Also wipe this session's entire isolated sandbox container directory
  const sessionSandboxDir = path.resolve(SANDBOXES_DIR, `user_${userId}`, `session_${sessionId}`);
  if (sessionSandboxDir.startsWith(SANDBOXES_DIR + path.sep) && fs.existsSync(sessionSandboxDir)) {
    fs.rmSync(sessionSandboxDir, { recursive: true, force: true });
  }

  db.prepare(
    `UPDATE whatsapp_sessions
     SET status = 'disconnected', pairing_code = '', qr_data_url = '', status_message = 'البوت غير متصل — تم فصل الجلسة وحذف الحاوية المعزولة', expires_at = NULL, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(sessionId, userId);

  appendSessionLog(sessionId, 'info', 'تم إيقاف الحاوية المعزولة وإتلاف جميع ملفاتها ومفاتيح الربط.');
  createUserNotification(userId, 'تم فصل اتصال واتساب', 'تم تسجيل الخروج وحذف حاوية الجلسة بأمان.');
}
