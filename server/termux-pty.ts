import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { WORKSPACES_DIR, ensureWorkspaceWritableBySandbox, syncWorkspaceFilesToDb } from './db.ts';

const SANDBOX_UID = 65534; // nobody
const SANDBOX_GID = 65534; // nogroup
const TERMUX_SYS_DIR = '/tmp/mohamed-termux-sys';
const TERMUX_BIN_DIR = path.join(TERMUX_SYS_DIR, 'bin');
const TERMUX_HOMES_DIR = '/tmp/mohamed-termux-homes';
const PTY_BRIDGE_PATH = path.join(TERMUX_SYS_DIR, 'pty_bridge.py');
const BASHRC_PATH = path.join(TERMUX_SYS_DIR, 'termux.bashrc');
const MAX_CONCURRENT_SESSIONS = 6;
const MAX_SCROLLBACK_CHARS = 32768;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const WS_TICKET_TTL_MS = 45 * 1000;

interface WsTicketRecord {
  actorEmail: string;
  expiresAt: number;
}

const wsTickets = new Map<string, WsTicketRecord>();

export function issueTermuxWsTicket(actorEmail: string): { ticket: string; expiresInSeconds: number } {
  const now = Date.now();
  for (const [k, v] of wsTickets.entries()) {
    if (v.expiresAt <= now) wsTickets.delete(k);
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  wsTickets.set(ticket, { actorEmail, expiresAt: now + WS_TICKET_TTL_MS });
  return { ticket, expiresInSeconds: Math.floor(WS_TICKET_TTL_MS / 1000) };
}

export function consumeTermuxWsTicket(ticket: string): WsTicketRecord | null {
  if (!ticket) return null;
  const rec = wsTickets.get(ticket);
  if (!rec) return null;
  wsTickets.delete(ticket);
  if (rec.expiresAt <= Date.now()) return null;
  return rec;
}

const PTY_BRIDGE_PYTHON = `#!/usr/bin/env python3
import base64
import fcntl
import json
import os
import pty
import resource
import selectors
import signal
import struct
import sys
import termios

def set_winsize(fd, rows, cols):
    rows = max(10, min(int(rows), 200))
    cols = max(20, min(int(cols), 400))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

def main():
    cwd = sys.argv[1]
    home_dir = sys.argv[2]
    rcfile = sys.argv[3]
    drop_uid = int(sys.argv[4])
    cols = int(sys.argv[5])
    rows = int(sys.argv[6])

    master_fd, slave_fd = pty.openpty()
    set_winsize(master_fd, rows, cols)

    pid = os.fork()
    if pid == 0:
        try:
            os.setsid()
            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
            os.dup2(slave_fd, 0)
            os.dup2(slave_fd, 1)
            os.dup2(slave_fd, 2)
            if slave_fd > 2:
                os.close(slave_fd)
            if master_fd > 2:
                os.close(master_fd)

            try:
                resource.setrlimit(resource.RLIMIT_FSIZE, (50 * 1024 * 1024, 50 * 1024 * 1024))
            except Exception:
                pass
            try:
                resource.setrlimit(resource.RLIMIT_NPROC, (128, 128))
            except Exception:
                pass

            if drop_uid > 0:
                os.setgid(drop_uid)
                os.setuid(drop_uid)

            os.chdir(cwd)
            os.environ["HOME"] = home_dir
            os.execvp("/bin/bash", ["bash", "--rcfile", rcfile, "-i"])
        except Exception as exc:
            sys.stderr.write(f"Termux PTY launch failed: {exc}\\n")
            os._exit(127)

    os.close(slave_fd)
    sel = selectors.DefaultSelector()
    stdin_fd = sys.stdin.fileno()
    os.set_blocking(master_fd, False)
    os.set_blocking(stdin_fd, False)
    sel.register(master_fd, selectors.EVENT_READ)
    sel.register(stdin_fd, selectors.EVENT_READ)

    stdin_buf = b""
    alive = True

    def forward_sigterm(signum, frame):
        try:
            os.killpg(pid, signal.SIGTERM)
        except Exception:
            pass

    signal.signal(signal.SIGTERM, forward_sigterm)

    while alive:
        try:
            events = sel.select(timeout=1.0)
        except InterruptedError:
            continue
        except Exception:
            break

        for key, _ in events:
            if key.fd == master_fd:
                try:
                    data = os.read(master_fd, 65536)
                    if not data:
                        alive = False
                        break
                    os.write(1, data)
                except OSError:
                    alive = False
                    break
            elif key.fd == stdin_fd:
                try:
                    chunk = os.read(stdin_fd, 65536)
                    if not chunk:
                        alive = False
                        break
                    stdin_buf += chunk
                    while b"\\n" in stdin_buf:
                        line, stdin_buf = stdin_buf.split(b"\\n", 1)
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            msg = json.loads(line.decode("utf-8"))
                            kind = msg.get("t")
                            if kind == "i":
                                raw = base64.b64decode(msg.get("d", ""))
                                if raw:
                                    os.write(master_fd, raw)
                            elif kind == "r":
                                set_winsize(master_fd, msg.get("r", 24), msg.get("c", 80))
                            elif kind == "k":
                                try:
                                    os.killpg(pid, signal.SIGKILL)
                                except Exception:
                                    pass
                                alive = False
                                break
                        except Exception:
                            pass
                except OSError:
                    alive = False
                    break

    sel.close()
    try:
        os.close(master_fd)
    except OSError:
        pass
    try:
        _, status = os.waitpid(pid, 0)
        if os.WIFEXITED(status):
            sys.exit(os.WEXITSTATUS(status))
    except Exception:
        pass
    sys.exit(0)

if __name__ == "__main__":
    main()
`;

const TERMUX_BASHRC = `export TERM="xterm-256color"
export COLORTERM="truecolor"
export PREFIX="/data/data/com.termux/files/usr"
export TERMUX_VERSION="0.118.1"
export HISTFILE="$HOME/.termux_history"
export HISTSIZE=500
export HISTFILESIZE=500

alias ls='ls --color=auto'
alias ll='ls -la --color=auto'
alias la='ls -A --color=auto'
alias grep='grep --color=auto'
alias python='python3'
alias cls='clear'

__termux_prompt() {
  local exit_code=$?
  local rel_dir="\${PWD/#$WORKSPACE_ROOT/\\~}"
  if [ "$rel_dir" = "$PWD" ]; then
    rel_dir="\\w"
  fi
  if [ $exit_code -eq 0 ]; then
    PS1="\\[\\e[1;32m\\]\${rel_dir}\\[\\e[0m\\] \\[\\e[1;37m\\]\\$\\[\\e[0m\\] "
  else
    PS1="\\[\\e[1;31m\\][\${exit_code}]\\[\\e[0m\\] \\[\\e[1;32m\\]\${rel_dir}\\[\\e[0m\\] \\[\\e[1;37m\\]\\$\\[\\e[0m\\] "
  fi
}
PROMPT_COMMAND=__termux_prompt

if [ -z "$__TERMUX_MOTD_SHOWN" ]; then
  export __TERMUX_MOTD_SHOWN=1
  printf "\\e[1;37mWelcome to Termux!\\e[0m\\n\\n"
  printf "MOHAMED EL ARABY · Sandboxed Linux Shell (\${PROJECT_SLUG:-workspace})\\n\\n"
  printf "Working with packages & tools:\\n"
  printf "  \\e[36mpkg list-installed\\e[0m  List preinstalled packages\\n"
  printf "  \\e[36mtermux-info\\e[0m         Show Linux & SDK environment\\n"
  printf "  \\e[36mwa-bot --help\\e[0m       Run & verify WhatsApp Baileys bots\\n"
  printf "  \\e[36mnano <file>\\e[0m         Terminal editor (or cat > file)\\n\\n"
fi
`;

const TERMUX_INFO_SH = `#!/usr/bin/env bash
echo "Termux Web Environment (MOHAMED EL ARABY Developer Sandbox)"
echo "OS/Kernel:   $(uname -srm)"
echo "User (UID):  $(id -un) ($(id -u))"
echo "Workspace:   $WORKSPACE_ROOT"
echo "Node.js:     $(node -v 2>/dev/null || echo unavailable)"
echo "Python 3:    $(python3 --version 2>/dev/null || echo unavailable)"
echo "Git:         $(git --version 2>/dev/null || echo unavailable)"
echo "Baileys SDK: $(NODE_PATH=/app/applet/node_modules node --input-type=commonjs -e 'try{require.resolve("@whiskeysockets/baileys");console.log("ready");}catch{console.log("missing");}' 2>/dev/null)"
`;

const TERMUX_PKG_SH = `#!/usr/bin/env bash
cmd="\${1:-help}"
shift || true
case "$cmd" in
  list-installed)
    echo "Listing... Done"
    echo "bash/stable $(bash --version | head -n1)"
    echo "nodejs/stable $(node -v 2>/dev/null)"
    echo "npm/stable $(npm -v 2>/dev/null)"
    echo "python/stable $(python3 --version 2>/dev/null)"
    echo "git/stable $(git --version 2>/dev/null)"
    echo "curl/stable $(curl --version 2>/dev/null | head -n1)"
    echo "baileys-sdk/platform preloaded via NODE_PATH"
    ;;
  search)
    q="\${1:-}"
    echo "Available in sandbox: bash, nodejs, npm, python3, git, curl, tar, unzip, grep, sed, awk, nano, wa-bot"
    if [ -n "$q" ]; then
      echo "Searching workspace & npm registry for: $q"
      npm search "$q" --long=false 2>/dev/null | head -n 12 || true
    fi
    ;;
  update|upgrade)
    echo "Sandbox base OS packages are read-only & managed by platform host."
    echo "Use 'npm install <pkg>' inside your project folder for Node dependencies."
    ;;
  install)
    if [ -z "$1" ]; then
      echo "Usage: pkg install <package>"
      exit 1
    fi
    echo "Notice: OS root filesystem is read-only inside this sandbox (UID $(id -u))."
    echo "For Node.js bot packages, run: npm install $*"
    exit 1
    ;;
  *)
    echo "Usage: pkg <command> [args]"
    echo "Commands: list-installed | search <term> | update | upgrade | install <pkg>"
    ;;
esac
`;

const TERMUX_WABOT_SH = `#!/usr/bin/env bash
sub="\${1:-help}"
shift || true
case "$sub" in
  check)
    NODE_PATH=/app/applet/node_modules node --input-type=commonjs -e '
      const b = require("@whiskeysockets/baileys");
      const q = require("qrcode");
      console.log("Baileys exports:", Object.keys(b).slice(0, 6).join(", "));
      console.log("QRCode ready:", typeof q.toDataURL === "function");
    '
    ;;
  init)
    target="\${1:-whatsapp.js}"
    if [ -e "$target" ]; then
      echo "File already exists: $target"
      exit 1
    fi
    cat << 'EOF' > "$target"
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');

async function startWhatsAppBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_session');
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: true,
  });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') console.log('WhatsApp Bot Connected!');
    if (connection === 'close') console.log('Closed:', lastDisconnect?.error?.message || '');
  });
}

startWhatsAppBot().catch(console.error);
EOF
    echo "Created real Baileys bot template at $target"
    ;;
  run)
    target="\${1:-index.js}"
    if [ ! -f "$target" ]; then
      echo "Bot entry file not found: $target"
      exit 1
    fi
    exec node "$target"
    ;;
  *)
    echo "wa-bot — MOHAMED EL ARABY WhatsApp Bot CLI"
    echo "Usage:"
    echo "  wa-bot check           Verify Baileys & QRCode modules"
    echo "  wa-bot init [file.js]  Create starter Baileys WhatsApp bot file"
    echo "  wa-bot run <file.js>   Execute bot script inside sandbox"
    ;;
esac
`;

const TERMUX_NANO_PY = `#!/usr/bin/env python3
import curses
import os
import sys

def main(stdscr, filepath):
    curses.raw()
    stdscr.keypad(True)
    lines = [""]
    if os.path.exists(filepath):
        with open(filepath, "r", encoding="utf-8", errors="replace") as f:
            content = f.read().splitlines()
            lines = content if content else [""]

    cy, cx = 0, 0
    scroll = 0
    dirty = False
    status = f"[ Read {len(lines)} lines ]"

    while True:
        h, w = stdscr.getmaxyx()
        edit_h = max(1, h - 3)
        if cy < scroll:
            scroll = cy
        elif cy >= scroll + edit_h:
            scroll = cy - edit_h + 1

        stdscr.erase()
        title = f"  GNU nano (Termux Web)   {filepath}{' *' if dirty else ''}"
        stdscr.addnstr(0, 0, title.ljust(w), w - 1, curses.A_REVERSE)

        for idx in range(edit_h):
            li = scroll + idx
            if li < len(lines):
                stdscr.addnstr(idx + 1, 0, lines[li], w - 1)

        stdscr.addnstr(h - 2, 0, status[: w - 1].center(w - 1), w - 1, curses.A_REVERSE)
        stdscr.addnstr(h - 1, 0, "^O Write Out   ^X Exit   Arrow Keys Move", w - 1)

        screen_y = max(1, min(h - 3, cy - scroll + 1))
        screen_x = max(0, min(w - 1, cx))
        stdscr.move(screen_y, screen_x)
        stdscr.refresh()

        ch = stdscr.getch()
        if ch == 24:  # Ctrl+X
            if dirty:
                status = "Save modified buffer? Press ^O to Save or ^X again to Discard"
                dirty = False
                continue
            break
        elif ch == 15:  # Ctrl+O
            parent = os.path.dirname(os.path.abspath(filepath))
            if parent:
                os.makedirs(parent, exist_ok=True)
            with open(filepath, "w", encoding="utf-8") as f:
                f.write("\\n".join(lines) + "\\n")
            dirty = False
            status = f"[ Wrote {len(lines)} lines to {filepath} ]"
        elif ch == curses.KEY_UP:
            if cy > 0:
                cy -= 1
                cx = min(cx, len(lines[cy]))
        elif ch == curses.KEY_DOWN:
            if cy + 1 < len(lines):
                cy += 1
                cx = min(cx, len(lines[cy]))
        elif ch == curses.KEY_LEFT:
            if cx > 0:
                cx -= 1
            elif cy > 0:
                cy -= 1
                cx = len(lines[cy])
        elif ch == curses.KEY_RIGHT:
            if cx < len(lines[cy]):
                cx += 1
            elif cy + 1 < len(lines):
                cy += 1
                cx = 0
        elif ch in (curses.KEY_BACKSPACE, 127, 8):
            dirty = True
            if cx > 0:
                lines[cy] = lines[cy][: cx - 1] + lines[cy][cx:]
                cx -= 1
            elif cy > 0:
                prev_len = len(lines[cy - 1])
                lines[cy - 1] += lines[cy]
                lines.pop(cy)
                cy -= 1
                cx = prev_len
        elif ch in (10, 13):
            dirty = True
            rest = lines[cy][cx:]
            lines[cy] = lines[cy][:cx]
            lines.insert(cy + 1, rest)
            cy += 1
            cx = 0
        elif 32 <= ch <= 126:
            dirty = True
            lines[cy] = lines[cy][:cx] + chr(ch) + lines[cy][cx:]
            cx += 1

if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: nano <filename>\\n")
        sys.exit(1)
    curses.wrapper(main, sys.argv[1])
`;

function ensureTermuxSystemFiles(): void {
  fs.mkdirSync(TERMUX_BIN_DIR, { recursive: true, mode: 0o755 });
  fs.mkdirSync(TERMUX_HOMES_DIR, { recursive: true, mode: 0o711 });
  try {
    fs.chmodSync(TERMUX_SYS_DIR, 0o755);
    fs.chmodSync(TERMUX_BIN_DIR, 0o755);
    fs.chmodSync(TERMUX_HOMES_DIR, 0o711);
  } catch {
    // ignore
  }

  fs.writeFileSync(PTY_BRIDGE_PATH, PTY_BRIDGE_PYTHON, { mode: 0o755 });
  fs.writeFileSync(BASHRC_PATH, TERMUX_BASHRC, { mode: 0o644 });

  const bins: Array<[string, string]> = [
    ['termux-info', TERMUX_INFO_SH],
    ['pkg', TERMUX_PKG_SH],
    ['wa-bot', TERMUX_WABOT_SH],
    ['nano', TERMUX_NANO_PY],
  ];
  for (const [name, content] of bins) {
    const p = path.join(TERMUX_BIN_DIR, name);
    fs.writeFileSync(p, content, { mode: 0o755 });
    try {
      fs.chmodSync(p, 0o755);
    } catch {
      // ignore
    }
  }
}

export interface TermuxSessionSummary {
  sessionId: string;
  projectId: number;
  projectSlug: string;
  workspaceDir: string;
  title: string;
  pid: number | null;
  alive: boolean;
  createdAt: string;
}

interface TermuxPtySession {
  sessionId: string;
  projectId: number;
  projectSlug: string;
  workspaceDir: string;
  workspacePath: string;
  title: string;
  process: ChildProcessWithoutNullStreams;
  pid: number | null;
  alive: boolean;
  scrollback: string;
  clients: Set<WebSocket>;
  createdAt: string;
  lastActivityAt: number;
  idleTimer: NodeJS.Timeout | null;
}

const sessions = new Map<string, TermuxPtySession>();
let sessionCounter = 0;

function appendScrollback(sess: TermuxPtySession, chunk: string): void {
  sess.scrollback += chunk;
  if (sess.scrollback.length > MAX_SCROLLBACK_CHARS) {
    sess.scrollback = sess.scrollback.slice(-MAX_SCROLLBACK_CHARS);
  }
}

function scheduleIdleCleanup(sess: TermuxPtySession): void {
  if (sess.idleTimer) clearTimeout(sess.idleTimer);
  sess.idleTimer = setTimeout(() => {
    if (sess.clients.size === 0 && Date.now() - sess.lastActivityAt >= IDLE_TIMEOUT_MS) {
      killTermuxSession(sess.sessionId);
    } else {
      scheduleIdleCleanup(sess);
    }
  }, 60 * 1000);
}

export function listTermuxSessions(): TermuxSessionSummary[] {
  return Array.from(sessions.values()).map((s) => ({
    sessionId: s.sessionId,
    projectId: s.projectId,
    projectSlug: s.projectSlug,
    workspaceDir: s.workspaceDir,
    title: s.title,
    pid: s.pid,
    alive: s.alive,
    createdAt: s.createdAt,
  }));
}

export function createTermuxSession(options: {
  projectId: number;
  projectSlug: string;
  workspaceDir: string;
  cols: number;
  rows: number;
}): TermuxPtySession {
  if (sessions.size >= MAX_CONCURRENT_SESSIONS) {
    // Reap dead or oldest idle session
    const dead = Array.from(sessions.values()).find((s) => !s.alive);
    if (dead) {
      sessions.delete(dead.sessionId);
    } else {
      const oldest = Array.from(sessions.values()).sort(
        (a, b) => a.lastActivityAt - b.lastActivityAt
      )[0];
      if (oldest) killTermuxSession(oldest.sessionId);
    }
  }

  ensureTermuxSystemFiles();

  const workspacePath = path.resolve(WORKSPACES_DIR, options.workspaceDir);
  if (!workspacePath.startsWith(WORKSPACES_DIR + path.sep)) {
    throw new Error('مسار مساحة العمل غير صالح');
  }
  fs.mkdirSync(workspacePath, { recursive: true });
  ensureWorkspaceWritableBySandbox(workspacePath);

  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const dropUid = isRoot ? SANDBOX_UID : 0;

  const homeDir = path.join(TERMUX_HOMES_DIR, `proj_${options.projectId}`);
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o755 });
  if (isRoot) {
    try {
      fs.chownSync(homeDir, SANDBOX_UID, SANDBOX_GID);
    } catch {
      // ignore
    }
  }

  sessionCounter += 1;
  const sessionId = `tmx_${sessionCounter}_${crypto.randomBytes(4).toString('hex')}`;

  const child = spawn(
    'python3',
    [
      PTY_BRIDGE_PATH,
      workspacePath,
      homeDir,
      BASHRC_PATH,
      String(dropUid),
      String(options.cols || 96),
      String(options.rows || 28),
    ],
    {
      cwd: workspacePath,
      shell: false,
      env: {
        PATH: `${TERMUX_BIN_DIR}:/usr/local/bin:/usr/bin:/bin`,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        LANG: 'C.UTF-8',
        LC_ALL: 'C.UTF-8',
        HOME: homeDir,
        WORKSPACE_ROOT: workspacePath,
        PROJECT_ID: String(options.projectId),
        PROJECT_SLUG: options.projectSlug,
        NODE_PATH: path.resolve(process.cwd(), 'node_modules'),
        PYTHONUNBUFFERED: '1',
        PYTHONDONTWRITEBYTECODE: '1',
      },
    }
  );

  const sess: TermuxPtySession = {
    sessionId,
    projectId: options.projectId,
    projectSlug: options.projectSlug,
    workspaceDir: options.workspaceDir,
    workspacePath,
    title: `[${sessionCounter}] bash · ${options.projectSlug}`,
    process: child,
    pid: child.pid ?? null,
    alive: true,
    scrollback: '',
    clients: new Set<WebSocket>(),
    createdAt: new Date().toISOString(),
    lastActivityAt: Date.now(),
    idleTimer: null,
  };

  sessions.set(sessionId, sess);
  scheduleIdleCleanup(sess);

  let syncDebounce: NodeJS.Timeout | null = null;
  const triggerDebouncedSync = () => {
    if (syncDebounce) clearTimeout(syncDebounce);
    syncDebounce = setTimeout(() => {
      try {
        syncWorkspaceFilesToDb(sess.projectId, sess.workspaceDir);
      } catch {
        // ignore sync races
      }
    }, 800);
  };

  child.stdout.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    sess.lastActivityAt = Date.now();
    appendScrollback(sess, text);
    triggerDebouncedSync();
    for (const ws of sess.clients) {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: 'output', data: text }));
      }
    }
  });

  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    appendScrollback(sess, text);
    for (const ws of sess.clients) {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: 'output', data: text }));
      }
    }
  });

  child.on('exit', (code) => {
    sess.alive = false;
    if (sess.idleTimer) clearTimeout(sess.idleTimer);
    if (syncDebounce) clearTimeout(syncDebounce);
    try {
      syncWorkspaceFilesToDb(sess.projectId, sess.workspaceDir);
    } catch {
      // ignore
    }
    const exitNotice = `\r\n\x1b[33m[Process completed (code ${code ?? 0}) - press Enter or start New Session]\x1b[0m\r\n`;
    appendScrollback(sess, exitNotice);
    for (const ws of sess.clients) {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: 'output', data: exitNotice }));
        ws.send(JSON.stringify({ type: 'exit', code: code ?? 0 }));
      }
    }
  });

  return sess;
}

export function getTermuxSession(sessionId: string): TermuxPtySession | undefined {
  return sessions.get(sessionId);
}

export function writeToTermuxSession(sessionId: string, data: string): void {
  const sess = sessions.get(sessionId);
  if (!sess || !sess.alive || !sess.process.stdin.writable) return;
  sess.lastActivityAt = Date.now();
  const payload = JSON.stringify({ t: 'i', d: Buffer.from(data, 'utf8').toString('base64') });
  sess.process.stdin.write(`${payload}\n`);
}

export function resizeTermuxSession(sessionId: string, cols: number, rows: number): void {
  const sess = sessions.get(sessionId);
  if (!sess || !sess.alive || !sess.process.stdin.writable) return;
  const payload = JSON.stringify({ t: 'r', c: Math.max(20, cols), r: Math.max(8, rows) });
  sess.process.stdin.write(`${payload}\n`);
}

export function killTermuxSession(sessionId: string): boolean {
  const sess = sessions.get(sessionId);
  if (!sess) return false;
  if (sess.idleTimer) clearTimeout(sess.idleTimer);
  if (sess.alive && sess.process.stdin.writable) {
    try {
      sess.process.stdin.write(`${JSON.stringify({ t: 'k' })}\n`);
    } catch {
      // ignore
    }
  }
  try {
    sess.process.kill('SIGTERM');
  } catch {
    // ignore
  }
  sess.alive = false;
  sessions.delete(sessionId);
  try {
    syncWorkspaceFilesToDb(sess.projectId, sess.workspaceDir);
  } catch {
    // ignore
  }
  return true;
}

export function attachWebSocketToTermuxSession(
  ws: WebSocket,
  sess: TermuxPtySession
): void {
  sess.clients.add(ws);
  sess.lastActivityAt = Date.now();
  ws.send(
    JSON.stringify({
      type: 'ready',
      session: {
        sessionId: sess.sessionId,
        projectId: sess.projectId,
        projectSlug: sess.projectSlug,
        workspaceDir: sess.workspaceDir,
        title: sess.title,
        pid: sess.pid,
        alive: sess.alive,
        createdAt: sess.createdAt,
      },
      scrollback: sess.scrollback,
    })
  );

  ws.on('message', (raw) => {
    try {
      const parsed = JSON.parse(raw.toString('utf8')) as {
        type?: string;
        data?: string;
        cols?: number;
        rows?: number;
      };
      if (parsed.type === 'input' && typeof parsed.data === 'string') {
        writeToTermuxSession(sess.sessionId, parsed.data);
      } else if (
        parsed.type === 'resize' &&
        typeof parsed.cols === 'number' &&
        typeof parsed.rows === 'number'
      ) {
        resizeTermuxSession(sess.sessionId, parsed.cols, parsed.rows);
      } else if (parsed.type === 'kill') {
        killTermuxSession(sess.sessionId);
      }
    } catch {
      // ignore malformed messages
    }
  });

  ws.on('close', () => {
    sess.clients.delete(ws);
    try {
      syncWorkspaceFilesToDb(sess.projectId, sess.workspaceDir);
    } catch {
      // ignore
    }
  });
}
