import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import {
  Download,
  Maximize2,
  Menu,
  Minimize2,
  Plus,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import type { Project } from '../types';
import {
  applyStickyModifiersToInput,
  encodeTermuxExtraKey,
  type TermuxExtraKeyId,
  type TermuxModifiers,
} from '../utils/termuxKeys';

interface DevIdeWorkspaceProps {
  projects: Project[];
  selectedProjectId: number;
  onSelectProject: (id: number) => void;
  onProjectsChanged: () => void;
}

interface TermuxSessionInfo {
  sessionId: string;
  projectId: number;
  projectSlug: string;
  workspaceDir: string;
  title: string;
  pid: number | null;
  alive: boolean;
  createdAt: string;
}

const EXTRA_KEYS_ROW_1: Array<{ id: TermuxExtraKeyId; label: string; ariaLabel: string }> = [
  { id: 'ESC', label: 'ESC', ariaLabel: 'Escape' },
  { id: 'SLASH', label: '/', ariaLabel: 'Slash' },
  { id: 'MINUS', label: '-', ariaLabel: 'Minus' },
  { id: 'HOME', label: 'HOME', ariaLabel: 'Home' },
  { id: 'UP', label: '↑', ariaLabel: 'Up Arrow' },
  { id: 'END', label: 'END', ariaLabel: 'End' },
  { id: 'PGUP', label: 'PGUP', ariaLabel: 'Page Up' },
  { id: 'PIPE', label: '|', ariaLabel: 'Pipe' },
];

const EXTRA_KEYS_ROW_2: Array<{ id: TermuxExtraKeyId; label: string; ariaLabel: string }> = [
  { id: 'TAB', label: 'TAB', ariaLabel: 'Tab' },
  { id: 'CTRL', label: 'CTRL', ariaLabel: 'Control Modifier' },
  { id: 'ALT', label: 'ALT', ariaLabel: 'Alt Modifier' },
  { id: 'LEFT', label: '←', ariaLabel: 'Left Arrow' },
  { id: 'DOWN', label: '↓', ariaLabel: 'Down Arrow' },
  { id: 'RIGHT', label: '→', ariaLabel: 'Right Arrow' },
  { id: 'PGDN', label: 'PGDN', ariaLabel: 'Page Down' },
  { id: 'TILDE', label: '~', ariaLabel: 'Tilde' },
];

export function DevIdeWorkspace({
  projects,
  selectedProjectId,
  onSelectProject,
  onProjectsChanged,
}: DevIdeWorkspaceProps) {
  const [sessions, setSessions] = useState<TermuxSessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [connState, setConnState] = useState<'connecting' | 'connected' | 'disconnected' | 'error'>('connecting');
  const [statusError, setStatusError] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [modifiers, setModifiers] = useState<TermuxModifiers>({ ctrl: false, alt: false });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const modifiersRef = useRef<TermuxModifiers>(modifiers);
  const activeSessionIdRef = useRef<string>('');

  useEffect(() => {
    modifiersRef.current = modifiers;
  }, [modifiers]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const refreshSessions = useCallback(async () => {
    try {
      const res = await apiFetch<{ sessions: TermuxSessionInfo[] }>('/api/dev/terminal/sessions', {
        isDev: true,
      });
      setSessions(res.sessions);
      return res.sessions;
    } catch {
      return [] as TermuxSessionInfo[];
    }
  }, []);

  const sendInputToPty = useCallback((raw: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && raw.length > 0) {
      ws.send(JSON.stringify({ type: 'input', data: raw }));
    }
  }, []);

  const connectTermuxSession = useCallback(
    async (opts: { projectId: number; sessionId?: string }) => {
      if (!opts.projectId) return;
      const term = xtermRef.current;
      const fit = fitAddonRef.current;
      if (!term || !fit) return;

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      setConnState('connecting');
      setStatusError('');

      try {
        const { ticket } = await apiFetch<{ ticket: string; expiresInSeconds: number }>(
          '/api/dev/terminal/ws-ticket',
          { method: 'POST', isDev: true }
        );

        fit.fit();
        const cols = Math.max(20, term.cols || 96);
        const rows = Math.max(8, term.rows || 28);

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const params = new URLSearchParams({
          ticket,
          projectId: String(opts.projectId),
          cols: String(cols),
          rows: String(rows),
        });
        if (opts.sessionId) {
          params.set('sessionId', opts.sessionId);
        }

        const ws = new WebSocket(`${proto}//${window.location.host}/ws/termux?${params.toString()}`);
        wsRef.current = ws;

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              data?: string;
              session?: TermuxSessionInfo;
              scrollback?: string;
              code?: number;
            };
            if (msg.type === 'ready' && msg.session) {
              setConnState('connected');
              setActiveSessionId(msg.session.sessionId);
              term.reset();
              if (msg.scrollback) {
                term.write(msg.scrollback);
              }
              fit.fit();
              ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
              term.focus();
              void refreshSessions();
            } else if (msg.type === 'output' && typeof msg.data === 'string') {
              term.write(msg.data);
            } else if (msg.type === 'exit') {
              setConnState('disconnected');
              void refreshSessions();
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          setConnState('error');
          setStatusError('تعذر الاتصال بخادم Termux التفاعلي');
        };

        ws.onclose = () => {
          if (wsRef.current === ws) {
            setConnState((prev) => (prev === 'error' ? 'error' : 'disconnected'));
          }
        };
      } catch (err) {
        setConnState('error');
        setStatusError(err instanceof Error ? err.message : 'تعذر تهيئة جلسة Termux');
      }
    },
    [refreshSessions]
  );

  // Initialize xterm.js instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 13.5,
      lineHeight: 1.25,
      scrollback: 5000,
      convertEol: false,
      allowProposedApi: false,
      theme: {
        background: '#000000',
        foreground: '#FFFFFF',
        cursor: '#CCCCCC',
        cursorAccent: '#000000',
        selectionBackground: 'rgba(255, 255, 255, 0.28)',
        black: '#000000',
        red: '#FF5555',
        green: '#50FA7B',
        yellow: '#F1FA8C',
        blue: '#5599FF',
        magenta: '#FF79C6',
        cyan: '#8BE9FD',
        white: '#F8F8F2',
        brightBlack: '#555555',
        brightRed: '#FF6E6E',
        brightGreen: '#69FF94',
        brightYellow: '#FFFFA5',
        brightBlue: '#88BBFF',
        brightMagenta: '#FF92DF',
        brightCyan: '#A4FFFF',
        brightWhite: '#FFFFFF',
      },
    });

    const fit = new FitAddon();
    const links = new WebLinksAddon();
    term.loadAddon(fit);
    term.loadAddon(links);
    term.open(el);
    fit.fit();

    xtermRef.current = term;
    fitAddonRef.current = fit;

    const dataDispose = term.onData((data) => {
      const mods = modifiersRef.current;
      const { payload, consumed } = applyStickyModifiersToInput(data, mods);
      if (consumed) {
        setModifiers({ ctrl: false, alt: false });
      }
      sendInputToPty(payload);
    });

    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // ignore resize errors during teardown
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      dataDispose.dispose();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sendInputToPty]);

  // Connect or switch project session when selectedProjectId changes
  useEffect(() => {
    if (!selectedProjectId || !xtermRef.current) return;
    let cancelled = false;

    const bootForProject = async () => {
      const existing = await refreshSessions();
      if (cancelled) return;
      const matching = existing.find((s) => s.alive && s.projectId === selectedProjectId);
      await connectTermuxSession({
        projectId: selectedProjectId,
        sessionId: matching?.sessionId,
      });
    };

    void bootForProject();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, connectTermuxSession, refreshSessions]);

  // Re-fit when fullscreen changes
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        fitAddonRef.current?.fit();
        const term = xtermRef.current;
        const ws = wsRef.current;
        if (term && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // ignore
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [fullscreen, drawerOpen]);

  const handleExtraKey = (keyId: TermuxExtraKeyId) => {
    if (keyId === 'CTRL') {
      setModifiers((prev) => ({ ...prev, ctrl: !prev.ctrl }));
      xtermRef.current?.focus();
      return;
    }
    if (keyId === 'ALT') {
      setModifiers((prev) => ({ ...prev, alt: !prev.alt }));
      xtermRef.current?.focus();
      return;
    }

    const seq = encodeTermuxExtraKey(keyId, modifiersRef.current);
    if (modifiersRef.current.ctrl || modifiersRef.current.alt) {
      setModifiers({ ctrl: false, alt: false });
    }
    if (seq) {
      sendInputToPty(seq);
    }
    xtermRef.current?.focus();
  };

  const handleNewSession = async () => {
    if (!selectedProjectId) return;
    setDrawerOpen(false);
    await connectTermuxSession({ projectId: selectedProjectId });
  };

  const handleSwitchSession = async (sess: TermuxSessionInfo) => {
    setDrawerOpen(false);
    if (sess.projectId !== selectedProjectId) {
      onSelectProject(sess.projectId);
    }
    await connectTermuxSession({ projectId: sess.projectId, sessionId: sess.sessionId });
  };

  const handleKillSession = async (sessionId: string) => {
    if (!sessionId) return;
    try {
      const res = await apiFetch<{ sessions: TermuxSessionInfo[] }>(
        `/api/dev/terminal/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE', isDev: true }
      );
      setSessions(res.sessions);
      if (sessionId === activeSessionIdRef.current) {
        const next = res.sessions.find((s) => s.alive) || null;
        if (next) {
          await handleSwitchSession(next);
        } else if (selectedProjectId) {
          await connectTermuxSession({ projectId: selectedProjectId });
        }
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'تعذر إنهاء الجلسة');
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !selectedProjectId) return;
    const fd = new FormData();
    Array.from(fileList).forEach((f) => fd.append('files', f));
    try {
      await apiFetch(`/api/dev/projects/${selectedProjectId}/upload-files`, {
        method: 'POST',
        isDev: true,
        body: fd,
      });
      setNoticeMsg(`تم رفع ${fileList.length} ملف إلى مجلد المشروع داخل Termux`);
      onProjectsChanged();
      setTimeout(() => setNoticeMsg(''), 3500);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'تعذر رفع الملفات');
    }
  };

  const handleDownloadZip = async () => {
    if (!selectedProjectId) return;
    try {
      await apiFetch(`/api/dev/projects/${selectedProjectId}/sync-files`, {
        method: 'POST',
        isDev: true,
      });
    } catch {
      // fallback to download directly
    }
    const a = document.createElement('a');
    a.href = `/api/projects/${selectedProjectId}/download`;
    a.click();
  };

  const activeSession = sessions.find((s) => s.sessionId === activeSessionId);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#000000]'
          : 'flex flex-col rounded-xl border border-[#24262E] bg-[#000000] overflow-hidden shadow-2xl'
      }
      data-testid="termux-shell-root"
    >
      {/* Termux Top Utility Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2028] bg-[#101114] px-3 py-2" dir="ltr">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            aria-label="قائمة جلسات Termux"
            data-testid="termux-drawer-toggle"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2B2F3A] bg-[#181A20] px-2.5 py-1.5 text-xs font-semibold text-[#E4E4E7] hover:border-[#4ADE80]/60"
          >
            <Menu className="h-3.5 w-3.5 text-[#50FA7B]" />
            <span dir="ltr" className="font-mono">Termux [{sessions.filter((s) => s.alive).length || 1}]</span>
          </button>

          <div className="hidden sm:flex items-center gap-2 font-mono text-xs text-[#9CA3AF]" dir="ltr">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                connState === 'connected'
                  ? 'bg-[#50FA7B]'
                  : connState === 'connecting'
                    ? 'bg-[#F1FA8C] animate-pulse'
                    : 'bg-[#FF5555]'
              }`}
            />
            <span className="truncate max-w-[220px]">
              {activeSession ? activeSession.title : 'bash · sandbox'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="termux-project-select" className="sr-only">
            مجلد المشروع
          </label>
          <select
            id="termux-project-select"
            value={selectedProjectId}
            onChange={(e) => onSelectProject(Number(e.target.value))}
            className="rounded-md border border-[#2B2F3A] bg-[#181A20] px-2.5 py-1 text-xs text-[#F4F4F5] max-w-[190px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.slug})
              </option>
            ))}
          </select>

          <label className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[#2B2F3A] bg-[#181A20] px-2.5 py-1 text-xs text-[#D4D4D8] hover:border-[#D4AF37]">
            <Upload className="h-3.5 w-3.5 text-[#D4AF37]" />
            <span className="hidden sm:inline">رفع ملف</span>
            <input
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => void handleUploadFiles(e.target.files)}
            />
          </label>

          <button
            type="button"
            onClick={() => void handleDownloadZip()}
            className="inline-flex items-center gap-1 rounded-md border border-[#2B2F3A] bg-[#181A20] px-2.5 py-1 text-xs text-[#D4AF37] hover:border-[#D4AF37]"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">ZIP</span>
          </button>

          <button
            type="button"
            onClick={() => setFullscreen((prev) => !prev)}
            aria-label={fullscreen ? 'تصغير الشاشة' : 'ملء الشاشة'}
            className="rounded-md border border-[#2B2F3A] bg-[#181A20] p-1.5 text-[#D4D4D8] hover:border-[#50FA7B]"
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {statusError && (
        <div className="flex items-center justify-between bg-[#2B1215] px-3 py-1.5 text-xs text-[#FF8A8A]">
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => selectedProjectId && void connectTermuxSession({ projectId: selectedProjectId })}
            className="underline font-semibold"
          >
            إعادة الاتصال
          </button>
        </div>
      )}

      {noticeMsg && (
        <div className="bg-[#0F2417] px-3 py-1.5 text-xs text-[#69FF94]">{noticeMsg}</div>
      )}

      {/* Main Termux Viewport + Authentic Left Slide-Out Drawer */}
      <div className={`relative flex flex-1 bg-[#000000] ${fullscreen ? 'min-h-0' : 'h-[470px]'}`} dir="ltr">
        {/* Slide-Out Termux Sessions Drawer */}
        {drawerOpen && (
          <div
            data-testid="termux-sessions-drawer"
            className="absolute inset-y-0 left-0 z-30 flex w-64 flex-col border-r border-[#2B2D35] bg-[#16171B] text-[#F4F4F5] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#25272E] px-3.5 py-3">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[#50FA7B]" />
                <span className="font-mono text-xs font-bold tracking-wide text-white">
                  TERMUX SESSIONS
                </span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="إغلاق القائمة"
                className="rounded p-1 text-[#9CA3AF] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {sessions.length === 0 ? (
                <div className="px-2 py-4 text-center font-mono text-xs text-[#71717A]">
                  No active sessions
                </div>
              ) : (
                sessions.map((sess) => {
                  const isCurrent = sess.sessionId === activeSessionId;
                  return (
                    <div
                      key={sess.sessionId}
                      className={`flex items-center justify-between rounded-md px-2.5 py-2 font-mono text-xs ${
                        isCurrent
                          ? 'bg-[#262A34] text-[#50FA7B]'
                          : 'text-[#D4D4D8] hover:bg-[#1E2028]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSwitchSession(sess)}
                        className="flex-1 truncate text-left"
                      >
                        {sess.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleKillSession(sess.sessionId)}
                        aria-label={`إنهاء الجلسة ${sess.title}`}
                        className="ml-2 text-[#71717A] hover:text-[#FF5555]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-[#25272E] p-2.5 space-y-2">
              <button
                type="button"
                onClick={() => void handleNewSession()}
                className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#242832] px-3 py-2 font-mono text-xs font-bold text-[#50FA7B] hover:bg-[#2F3542]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>NEW SESSION</span>
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    xtermRef.current?.clear();
                    setDrawerOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-[#2D303A] px-2 py-1.5 font-mono text-[11px] text-[#D4D4D8] hover:bg-[#22252E]"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>CLEAR</span>
                </button>
                <button
                  type="button"
                  onClick={() => activeSessionId && void handleKillSession(activeSessionId)}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-[#3B2022] bg-[#1F1214] px-2 py-1.5 font-mono text-[11px] text-[#FF6E6E] hover:bg-[#2B171A]"
                >
                  <Square className="h-3 w-3" />
                  <span>KILL</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Real xterm.js Canvas */}
        <div
          ref={containerRef}
          data-testid="termux-xterm-container"
          onClick={() => xtermRef.current?.focus()}
          className="h-full w-full bg-[#000000] p-2"
        />
      </div>

      {/* Authentic Termux Extra Keys Bar */}
      <div
        className="border-t border-[#1F2128] bg-[#121316] px-2 py-1.5 select-none space-y-1"
        dir="ltr"
        data-testid="termux-extra-keys"
      >
        <div className="grid grid-cols-8 gap-1">
          {EXTRA_KEYS_ROW_1.map((k) => (
            <button
              key={k.id}
              type="button"
              aria-label={k.ariaLabel}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleExtraKey(k.id)}
              className="rounded bg-[#1E2025] py-1.5 font-mono text-[11px] font-semibold text-[#E4E4E7] active:bg-[#32363F] hover:bg-[#2A2D35]"
            >
              {k.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-8 gap-1">
          {EXTRA_KEYS_ROW_2.map((k) => {
            const isActiveModifier =
              (k.id === 'CTRL' && modifiers.ctrl) || (k.id === 'ALT' && modifiers.alt);
            return (
              <button
                key={k.id}
                type="button"
                aria-label={k.ariaLabel}
                aria-pressed={k.id === 'CTRL' || k.id === 'ALT' ? isActiveModifier : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleExtraKey(k.id)}
                className={`rounded py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                  isActiveModifier
                    ? 'bg-[#1D3B28] text-[#50FA7B] ring-1 ring-[#50FA7B]/70'
                    : 'bg-[#1E2025] text-[#E4E4E7] hover:bg-[#2A2D35] active:bg-[#32363F]'
                }`}
              >
                {k.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 px-0.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleExtraKey('CTRL_C')}
              className="rounded bg-[#24181A] px-2.5 py-1 font-mono text-[10px] font-bold text-[#FF7979] hover:bg-[#342023]"
            >
              ^C
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleExtraKey('CTRL_D')}
              className="rounded bg-[#1E2025] px-2.5 py-1 font-mono text-[10px] font-bold text-[#F1FA8C] hover:bg-[#2A2D35]"
            >
              ^D
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleExtraKey('CTRL_L')}
              className="rounded bg-[#1E2025] px-2.5 py-1 font-mono text-[10px] font-bold text-[#8BE9FD] hover:bg-[#2A2D35]"
            >
              ^L
            </button>
            <button
              type="button"
              onClick={() => void handleNewSession()}
              className="rounded bg-[#16271C] px-2.5 py-1 font-mono text-[10px] font-bold text-[#50FA7B] hover:bg-[#1E3626]"
            >
              + Session
            </button>
          </div>
          <span className="font-mono text-[10px] text-[#71717A] truncate">
            Linux Sandbox · bash · node · python3 · baileys
          </span>
        </div>
      </div>
    </div>
  );
}
