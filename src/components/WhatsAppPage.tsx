import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Loader2,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCw,
  Save,
  ShieldCheck,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import type { BotCommandRule, Project, User, WhatsAppBotLogEntry, WhatsAppSession } from '../types';
import { getBotStatusLabel } from '../utils/validation';
import type { AppRoute } from './Navbar';

interface WhatsAppPageProps {
  user: User | null;
  projects: Project[];
  initialProjectId?: number;
  onNavigate: (route: AppRoute) => void;
}

const COUNTRY_CODES = [
  { code: '20', label: '+20 مصر' },
  { code: '966', label: '+966 السعودية' },
  { code: '971', label: '+971 الإمارات' },
  { code: '965', label: '+965 الكويت' },
  { code: '974', label: '+974 قطر' },
  { code: '973', label: '+973 البحرين' },
  { code: '968', label: '+968 عُمان' },
  { code: '962', label: '+962 الأردن' },
  { code: '964', label: '+964 العراق' },
  { code: '212', label: '+212 المغرب' },
  { code: '213', label: '+213 الجزائر' },
  { code: '216', label: '+216 تونس' },
  { code: '961', label: '+961 لبنان' },
  { code: '90', label: '+90 تركيا' },
  { code: '44', label: '+44 بريطانيا' },
  { code: '1', label: '+1 أمريكا / كندا' },
];

function formatArabicDateTime(value: string | null | undefined): string {
  if (!value) return 'لم يتصل بعد';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function WhatsAppPage({ user, projects, initialProjectId, onNavigate }: WhatsAppPageProps) {
  const availableBots = projects.filter((p) => p.has_access);

  const [sessions, setSessions] = useState<WhatsAppSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Add bot drawer state
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedBotId, setSelectedBotId] = useState<number>(
    initialProjectId || availableBots[0]?.id || 0
  );
  const [countryCode, setCountryCode] = useState('20');
  const [phoneLocal, setPhoneLocal] = useState('');
  const [newBotMethod, setNewBotMethod] = useState<'pairing' | 'qr'>('pairing');
  const [creatingBot, setCreatingBot] = useState(false);

  // Per-session interactive state
  const [methodOverrides, setMethodOverrides] = useState<Record<number, 'pairing' | 'qr'>>({});
  const [busyAction, setBusyAction] = useState<Record<number, string>>({});
  const [openLogsId, setOpenLogsId] = useState<number | null>(null);
  const [openCommandsId, setOpenCommandsId] = useState<number | null>(null);
  const [commandDrafts, setCommandDrafts] = useState<Record<number, BotCommandRule[]>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<number | null>(null);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadSessions = async () => {
    if (!user) return;
    setLoadingSessions(true);
    try {
      const res = await apiFetch<{ sessions: WhatsAppSession[] }>('/api/whatsapp/sessions');
      setSessions(res.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل جلسات البوتات');
    } finally {
      setLoadingSessions(false);
    }
  };

  useEffect(() => {
    if (!selectedBotId && availableBots.length > 0) {
      setSelectedBotId(availableBots[0].id);
    }
  }, [availableBots.length, selectedBotId]);

  useEffect(() => {
    loadSessions();
  }, [user?.id]);

  const mergeSessionUpdate = (
    prev: WhatsAppSession[],
    incoming: WhatsAppSession,
    fromHttpResponse = false
  ): WhatsAppSession[] => {
    const existingIndex = prev.findIndex((item) => item.id === incoming.id);
    const uniquePrev = prev.filter((item, idx) => item.id !== incoming.id || idx === existingIndex);
    if (existingIndex === -1) return [incoming, ...uniquePrev];

    const current = uniquePrev[existingIndex];
    const resolvedStates = new Set(['awaiting_pairing', 'awaiting_qr', 'connected', 'disconnected', 'error']);
    const transientStates = new Set(['generating_code', 'connecting', 'reconnecting']);
    if (fromHttpResponse && current && resolvedStates.has(current.status) && transientStates.has(incoming.status)) {
      return uniquePrev;
    }
    return uniquePrev.map((item) => (item.id === incoming.id ? incoming : item));
  };

  // Real-time SSE subscription for immediate stdout PAIRING_CODE / QR_CODE / status / logs streaming
  useEffect(() => {
    if (!user?.id || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/whatsapp/stream', { withCredentials: true });
    const onSessionEvent = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as { session?: WhatsAppSession };
        const updated = payload?.session;
        if (!updated || !updated.id) return;
        setSessions((prev) => mergeSessionUpdate(prev, updated, false));
      } catch {
        // ignore malformed SSE event
      }
    };
    es.addEventListener('session', onSessionEvent as EventListener);
    return () => {
      es.removeEventListener('session', onSessionEvent as EventListener);
      es.close();
    };
  }, [user?.id]);

  // Fallback polling while any bot is generating code, awaiting linking, or reconnecting
  useEffect(() => {
    const hasFastPending = sessions.some((s) =>
      ['generating_code', 'connecting', 'reconnecting'].includes(s.status)
    );
    const hasSlowPending = sessions.some((s) =>
      ['awaiting_pairing', 'awaiting_qr'].includes(s.status)
    );
    if ((!hasFastPending && !hasSlowPending) || !user) return;
    const timer = setInterval(loadSessions, hasFastPending ? 2000 : 4000);
    return () => clearInterval(timer);
  }, [sessions, user?.id]);

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
        <Smartphone className="mx-auto h-10 w-10 text-[#D4AF37]" />
        <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">
          نظام ربط وتشغيل بوتات واتساب
        </h1>
        <p className="text-sm text-[#9CA3AF]">
          يرجى تسجيل الدخول بحسابك المؤكد لإضافة بوت وتشغيله عبر الأجهزة المرتبطة في جلسة مشفرة ومستقلة.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('login')}
          className="rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D]"
        >
          تسجيل الدخول
        </button>
      </div>
    );
  }

  const composeFullPhone = () => {
    const raw = phoneLocal.trim();
    if (!raw) return '';
    if (raw.startsWith('+')) return raw;
    const digitsOnly = raw.replace(/[\s\-().]/g, '').replace(/^0+/, '');
    if (digitsOnly.startsWith(countryCode) && digitsOnly.length > countryCode.length + 6) {
      return `+${digitsOnly}`;
    }
    return `+${countryCode}${digitsOnly}`;
  };

  const handleCreateBot = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedBotId) {
      setError('يرجى اختيار البوت المطلوب تشغيله أولاً');
      return;
    }
    const fullPhone = composeFullPhone();
    setCreatingBot(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ session: WhatsAppSession }>('/api/whatsapp/bots', {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedBotId,
          phoneNumber: fullPhone,
          linkMethod: newBotMethod,
          method: newBotMethod === 'qr' ? 'qr' : 'code',
        }),
      });
      setSessions((prev) => mergeSessionUpdate(prev, res.session, true));
      setPhoneLocal('');
      setShowAddForm(false);
      if (res.session.status === 'disconnected' || res.session.status === 'error') {
        setError(res.session.status_message || 'البوت غير متصل');
      } else if (res.session.status_message) {
        setNotice(res.session.status_message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة البوت');
    } finally {
      setCreatingBot(false);
    }
  };

  const setBotBusy = (id: number, action: string | null) => {
    setBusyAction((prev) => {
      const copy = { ...prev };
      if (action) copy[id] = action;
      else delete copy[id];
      return copy;
    });
  };

  const handleStartBot = async (
    sess: WhatsAppSession,
    forceNewCode = false,
    explicitMethod?: 'pairing' | 'qr'
  ) => {
    const method = explicitMethod || methodOverrides[sess.id] || sess.link_method || 'pairing';
    setBotBusy(sess.id, 'start');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ session: WhatsAppSession; statusMessage?: string }>(
        `/api/whatsapp/bots/${sess.id}/start`,
        {
          method: 'POST',
          body: JSON.stringify({
            linkMethod: method,
            method: method === 'qr' ? 'qr' : 'code',
            phoneNumber: sess.phone_number,
            forceNewCode,
          }),
        }
      );
      setSessions((prev) => mergeSessionUpdate(prev, res.session, true));
      if (res.session.status === 'disconnected' || res.session.status === 'error') {
        setError(res.statusMessage || res.session.status_message || 'البوت غير متصل');
      } else if (res.statusMessage) {
        setNotice(res.statusMessage);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تشغيل البوت وتوليد الكود');
      await loadSessions();
    } finally {
      setBotBusy(sess.id, null);
    }
  };

  const handleSelectMethodAndRun = (sess: WhatsAppSession, nextMethod: 'pairing' | 'qr') => {
    setMethodOverrides((prev) => ({ ...prev, [sess.id]: nextMethod }));
    if (sess.status !== 'connected' && !busyAction[sess.id]) {
      void handleStartBot(sess, true, nextMethod);
    }
  };

  const handleStopBot = async (sess: WhatsAppSession) => {
    setBotBusy(sess.id, 'stop');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ session: WhatsAppSession }>(`/api/whatsapp/bots/${sess.id}/stop`, {
        method: 'POST',
      });
      setSessions((prev) => prev.map((item) => (item.id === sess.id ? res.session : item)));
      setNotice('تم إيقاف البوت مع الاحتفاظ ببيانات الجلسة المشفرة.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إيقاف البوت');
    } finally {
      setBotBusy(sess.id, null);
    }
  };

  const handleReconnectBot = async (sess: WhatsAppSession) => {
    setBotBusy(sess.id, 'reconnect');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ session: WhatsAppSession; statusMessage?: string }>(
        `/api/whatsapp/bots/${sess.id}/reconnect`,
        { method: 'POST' }
      );
      setSessions((prev) => mergeSessionUpdate(prev, res.session, true));
      if (res.session.status === 'disconnected' || res.session.status === 'error') {
        setError(res.statusMessage || res.session.status_message || 'البوت غير متصل');
      } else if (res.statusMessage) {
        setNotice(res.statusMessage);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إعادة الاتصال بالبوت');
      await loadSessions();
    } finally {
      setBotBusy(sess.id, null);
    }
  };

  const handleDeleteSession = async (id: number) => {
    setBotBusy(id, 'delete');
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/whatsapp/bots/${id}`, { method: 'DELETE' });
      setSessions((prev) => prev.filter((item) => item.id !== id));
      setConfirmDeleteId(null);
      if (openLogsId === id) setOpenLogsId(null);
      if (openCommandsId === id) setOpenCommandsId(null);
      setNotice('تم حذف الجلسة وإتلاف جميع مفاتيح التشفير الخاصة بها نهائياً.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف الجلسة');
    } finally {
      setBotBusy(id, null);
    }
  };

  const toggleLogsPanel = async (sess: WhatsAppSession) => {
    if (openLogsId === sess.id) {
      setOpenLogsId(null);
      return;
    }
    setOpenLogsId(sess.id);
    setOpenCommandsId(null);
    try {
      const res = await apiFetch<{ error_logs: WhatsAppBotLogEntry[] }>(
        `/api/whatsapp/bots/${sess.id}/logs`
      );
      setSessions((prev) =>
        prev.map((item) => (item.id === sess.id ? { ...item, error_logs: res.error_logs } : item))
      );
    } catch {
      // keep existing logs if refresh fails
    }
  };

  const toggleCommandsPanel = (sess: WhatsAppSession) => {
    if (openCommandsId === sess.id) {
      setOpenCommandsId(null);
      return;
    }
    setOpenCommandsId(sess.id);
    setOpenLogsId(null);
    setCommandDrafts((prev) => ({
      ...prev,
      [sess.id]: sess.commands.map((cmd) => ({ ...cmd })),
    }));
  };

  const updateCommandDraft = (
    sessionId: number,
    index: number,
    patch: Partial<BotCommandRule>
  ) => {
    setCommandDrafts((prev) => {
      const list = [...(prev[sessionId] || [])];
      list[index] = { ...list[index], ...patch };
      return { ...prev, [sessionId]: list };
    });
  };

  const addCommandRow = (sessionId: number) => {
    setCommandDrafts((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] || []), { trigger: '!', response: '', enabled: true }],
    }));
  };

  const removeCommandRow = (sessionId: number, index: number) => {
    setCommandDrafts((prev) => ({
      ...prev,
      [sessionId]: (prev[sessionId] || []).filter((_, idx) => idx !== index),
    }));
  };

  const handleSaveCommands = async (sess: WhatsAppSession) => {
    const draft = commandDrafts[sess.id] || sess.commands;
    setBotBusy(sess.id, 'commands');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ session: WhatsAppSession }>(
        `/api/whatsapp/bots/${sess.id}/commands`,
        {
          method: 'PUT',
          body: JSON.stringify({ commands: draft }),
        }
      );
      setSessions((prev) => prev.map((item) => (item.id === sess.id ? res.session : item)));
      setCommandDrafts((prev) => ({
        ...prev,
        [sess.id]: res.session.commands.map((cmd) => ({ ...cmd })),
      }));
      setNotice('تم حفظ أوامر البوت وتحديث قواعد الرد التلقائي.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ أوامر البوت');
    } finally {
      setBotBusy(sess.id, null);
    }
  };

  const handleCopyPairingCode = async (sessionId: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeId(sessionId);
      setTimeout(() => setCopiedCodeId(null), 2000);
    } catch {
      // ignore clipboard permission errors
    }
  };

  const badgeStyles = (tone: ReturnType<typeof getBotStatusLabel>['tone']) => {
    switch (tone) {
      case 'emerald':
        return 'border-emerald-800/70 bg-emerald-950/40 text-emerald-300';
      case 'gold':
        return 'border-[#D4AF37]/60 bg-[#D4AF37]/10 text-[#F2D57E]';
      case 'amber':
        return 'border-amber-800/70 bg-amber-950/40 text-amber-300';
      case 'red':
        return 'border-red-800/70 bg-red-950/40 text-red-300';
      case 'neutral':
      default:
        return 'border-[#2B2F3C] bg-[#0D0F14] text-[#A1A1AA]';
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      {/* Header & Primary Action */}
      <div className="flex flex-col gap-5 border-b border-[#1E212B] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="text-xs font-semibold tracking-wider text-[#D4AF37]">
            MOHAMED ELARABY · WHATSAPP LINKED DEVICES
          </div>
          <h1 className="font-display text-3xl font-bold text-[#F4F4F5]">
            لوحة ربط وإدارة بوتات واتساب
          </h1>
          <p className="max-w-2xl text-sm text-[#9CA3AF]">
            أضف بوتاتك في جلسات مشفرة ومستقلة تماماً لحسابك، وابدأ التشغيل عبر QR Code أو كود الربط برقم الهاتف
            من خادم البوت مباشرة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={loadSessions}
            disabled={loadingSessions}
            className="inline-flex items-center gap-2 rounded-lg border border-[#262934] bg-[#111318] px-4 py-2.5 text-xs font-semibold text-[#D4D4D8] hover:border-[#D4AF37]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
            <span>تحديث الحالة</span>
          </button>

          <button
            type="button"
            data-testid="add-bot-btn"
            onClick={() => {
              setShowAddForm((prev) => !prev);
              setError('');
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-2.5 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158]"
          >
            {showAddForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            <span>إضافة بوت</span>
          </button>
        </div>
      </div>

      {/* Global feedback */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-900/60 bg-red-950/30 p-4 text-xs text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#D4AF37]/40 bg-[#111318] p-4 text-xs text-[#E4E4E7]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]" />
          <span>{notice}</span>
        </div>
      )}

      {/* Add Bot Drawer/Panel */}
      {showAddForm && (
        <div className="rounded-xl border border-[#D4AF37]/40 bg-[#111318] p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-[#1E212B] pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#F4F4F5]">إضافة بوت جديد</h2>
              <p className="text-xs text-[#9CA3AF]">
                سيتم إنشاء مجلد وجلسة مشفرة مستقلة لهذا البوت لا يشاركها أي مستخدم آخر.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-lg border border-[#262934] p-1.5 text-[#9CA3AF] hover:text-[#F4F4F5]"
              aria-label="إغلاق نموذج إضافة البوت"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleCreateBot} className="grid grid-cols-1 gap-5 md:grid-cols-12">
            <div className="md:col-span-5 space-y-1.5">
              <label htmlFor="wa-add-bot" className="block text-xs font-medium text-[#D4D4D8]">
                البوت المطلوب تشغيله
              </label>
              <select
                id="wa-add-bot"
                value={selectedBotId}
                onChange={(e) => setSelectedBotId(Number(e.target.value))}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              >
                {availableBots.length === 0 ? (
                  <option value={0}>لا توجد بوتات متاحة في حسابك</option>
                ) : (
                  availableBots.map((bot) => (
                    <option key={bot.id} value={bot.id}>
                      {bot.title} ({bot.bot_name})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <label htmlFor="wa-country-code" className="block text-xs font-medium text-[#D4D4D8]">
                مفتاح الدولة
              </label>
              <select
                id="wa-country-code"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                dir="ltr"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4 space-y-1.5">
              <label htmlFor="wa-phone-input" className="block text-xs font-medium text-[#D4D4D8]">
                رقم الهاتف المرتبط بواتساب
              </label>
              <input
                id="wa-phone-input"
                type="tel"
                required
                dir="ltr"
                value={phoneLocal}
                onChange={(e) => setPhoneLocal(e.target.value)}
                placeholder="1034558764 أو +201034558764"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 font-mono text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="md:col-span-7 space-y-1.5">
              <span className="block text-xs font-medium text-[#D4D4D8]">طريقة الربط الافتراضية</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewBotMethod('pairing')}
                  className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    newBotMethod === 'pairing'
                      ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F2D57E]'
                      : 'border-[#262934] bg-[#0D0F14] text-[#9CA3AF]'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  <span>كود الربط (Pairing Code)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewBotMethod('qr')}
                  className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    newBotMethod === 'qr'
                      ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F2D57E]'
                      : 'border-[#262934] bg-[#0D0F14] text-[#9CA3AF]'
                  }`}
                >
                  <QrCode className="h-3.5 w-3.5" />
                  <span>QR Code</span>
                </button>
              </div>
            </div>

            <div className="md:col-span-5 flex items-end justify-end gap-3">
              {phoneLocal.trim() && (
                <div className="hidden sm:block text-xs text-[#9CA3AF] font-mono" dir="ltr">
                  {composeFullPhone()}
                </div>
              )}
              <button
                type="submit"
                disabled={creatingBot || availableBots.length === 0}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D] hover:bg-[#E5C158] disabled:opacity-50"
              >
                {creatingBot && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{creatingBot ? 'جاري الإنشاء والتوليد...' : 'إنشاء وتشغيل البوت وتوليد الكود'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Security & Linking Mechanism Brief */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-2.5">
          <h2 className="font-display text-sm font-bold text-[#F4F4F5]">
            طريقة الربط الرسمية (الأجهزة المرتبطة)
          </h2>
          <ol className="grid grid-cols-1 gap-1.5 text-xs text-[#9CA3AF] sm:grid-cols-2">
            <li>1. أضف البوت واضغط «تشغيل البوت» واختر QR أو Pairing Code.</li>
            <li>2. افتح تطبيق واتساب على هاتفك وانتقل إلى «الأجهزة المرتبطة».</li>
            <li>3. اختر «ربط جهاز» وامسح QR أو أدخل كود الربط برقم الهاتف.</li>
            <li>4. بعد التأكيد يتحول البوت تلقائياً إلى «متصل بنجاح».</li>
          </ol>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F4F4F5]">
            <ShieldCheck className="h-4 w-4 text-[#D4AF37]" />
            <span>عزل الجلسات وتشفيرها (AES-256-GCM)</span>
          </div>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            كل جلسة بوت معزولة ومشفرة بمفاتيح خاصة لحسابك فقط، ولا تُشارك مع أي مستخدم آخر، كما لا تطلب
            المنصة أبداً رمز SMS أو رقم التحقق بخطوتين (PIN).
          </p>
        </div>
      </div>

      {/* Bot Control List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold text-[#F4F4F5]">
            لوحة تحكم البوتات ({sessions.length})
          </h2>
        </div>

        {sessions.length === 0 ? (
          <div className="rounded-xl border border-[#22252E] bg-[#111318] p-10 text-center space-y-4">
            <Smartphone className="mx-auto h-9 w-9 text-[#52525B]" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#E4E4E7]">لا توجد بوتات مضافة في حسابك حالياً</p>
              <p className="text-xs text-[#9CA3AF]">
                اضغط على زر «إضافة بوت» بالأعلى لاختيار البوت وإدخال رقم هاتفك مع مفتاح الدولة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-2.5 text-xs font-bold text-[#090A0D] hover:bg-[#E5C158]"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة بوت</span>
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {sessions.map((sess) => {
              const badge = getBotStatusLabel(sess.status);
              const selectedMethod =
                methodOverrides[sess.id] ||
                (sess.status === 'awaiting_qr'
                  ? 'qr'
                  : sess.status === 'awaiting_pairing'
                    ? 'pairing'
                    : sess.link_method) ||
                'pairing';
              const actionRunning = busyAction[sess.id];
              const isPendingLink = ['generating_code', 'connecting', 'awaiting_pairing', 'awaiting_qr', 'reconnecting'].includes(
                sess.status
              );
              const isConnected = sess.status === 'connected';
              const logsOpen = openLogsId === sess.id;
              const commandsOpen = openCommandsId === sess.id;
              const draftCommands = commandDrafts[sess.id] || sess.commands;

              return (
                <article
                  key={sess.id}
                  data-testid={`bot-card-${sess.id}`}
                  className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-5"
                >
                  {/* Top Header: Bot title, Phone, Status Badge */}
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1D2029] pb-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
                        <span className="font-semibold text-[#D4AF37]">{sess.bot_name}</span>
                        {sess.phone_number && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#E4E4E7]" dir="ltr">
                              +{sess.phone_number}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-[#71717A]" />
                          <span>آخر اتصال: {formatArabicDateTime(sess.last_connected_at)}</span>
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#F4F4F5]">
                        {sess.project_title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        data-testid={`bot-status-${sess.id}`}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold ${badgeStyles(
                          badge.tone
                        )}`}
                      >
                        {isPendingLink && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>{badge.label}</span>
                      </span>
                    </div>
                  </div>

                  {/* Live Pairing Code / QR Display from Server */}
                  {sess.status === 'awaiting_pairing' && sess.pairing_code && (
                    <div
                      data-testid={`pairing-code-panel-${sess.id}`}
                      className="rounded-xl border border-[#D4AF37]/50 bg-[#090A0D] p-5 text-center space-y-3"
                    >
                      <div className="text-xs font-medium text-[#A1A1AA]">
                        كود الربط المُصدر مباشرة من خادم البوت:
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <div
                          data-testid={`pairing-code-value-${sess.id}`}
                          className="font-mono text-3xl font-bold tracking-[0.25em] text-[#D4AF37] tabular-nums select-all"
                          dir="ltr"
                        >
                          {sess.pairing_code}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyPairingCode(sess.id, sess.pairing_code)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#2B2F3C] px-2.5 py-1.5 text-xs text-[#D4D4D8] hover:border-[#D4AF37]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>{copiedCodeId === sess.id ? 'تم النسخ' : 'نسخ الكود'}</span>
                        </button>
                      </div>
                      <p className="text-xs text-[#9CA3AF]">
                        افتح واتساب &gt; الأجهزة المرتبطة &gt; ربط جهاز &gt; الربط برقم الهاتف وأدخل الكود أعلاه.
                      </p>
                    </div>
                  )}

                  {sess.status === 'awaiting_qr' && sess.qr_data_url && (
                    <div
                      data-testid={`qr-code-panel-${sess.id}`}
                      className="rounded-xl border border-[#262934] bg-[#090A0D] p-5 text-center space-y-3"
                    >
                      <img
                        src={sess.qr_data_url}
                        alt="رمز QR لربط واتساب"
                        className="mx-auto h-52 w-52 rounded-lg bg-white p-2"
                      />
                      <p className="text-xs text-[#9CA3AF]">
                        افتح واتساب على هاتفك &gt; الأجهزة المرتبطة &gt; ربط جهاز وامسح رمز QR.
                      </p>
                    </div>
                  )}

                  {sess.status_message && (
                    <div
                      className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                        sess.status === 'error'
                          ? 'border-red-900/50 bg-red-950/20 text-red-300'
                          : isConnected
                            ? 'border-emerald-900/50 bg-emerald-950/20 text-emerald-300'
                            : 'border-[#20232D] bg-[#0D0F14] text-[#A1A1AA]'
                      }`}
                    >
                      {sess.status_message}
                    </div>
                  )}

                  {/* Link Method Selector + Control Toolbar */}
                  <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                    <div className="flex shrink-0 items-center gap-1 rounded-lg border border-[#22252E] bg-[#0D0F14] p-1 w-fit">
                      <button
                        type="button"
                        data-testid={`method-pairing-btn-${sess.id}`}
                        disabled={Boolean(actionRunning)}
                        onClick={() => handleSelectMethodAndRun(sess, 'pairing')}
                        className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                          selectedMethod === 'pairing'
                            ? 'bg-[#D4AF37] text-[#090A0D]'
                            : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                        }`}
                      >
                        كود الربط (Pairing)
                      </button>
                      <button
                        type="button"
                        data-testid={`method-qr-btn-${sess.id}`}
                        disabled={Boolean(actionRunning)}
                        onClick={() => handleSelectMethodAndRun(sess, 'qr')}
                        className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                          selectedMethod === 'qr'
                            ? 'bg-[#D4AF37] text-[#090A0D]'
                            : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                        }`}
                      >
                        QR Code
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Start Bot */}
                      <button
                        type="button"
                        disabled={Boolean(actionRunning)}
                        onClick={() =>
                          handleStartBot(
                            sess,
                            !sess.has_credentials || selectedMethod !== sess.link_method
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-3.5 py-2 text-xs font-bold text-[#090A0D] hover:bg-[#E5C158] disabled:opacity-50"
                      >
                        {actionRunning === 'start' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        <span>تشغيل البوت</span>
                      </button>

                      {/* Stop Bot */}
                      <button
                        type="button"
                        disabled={Boolean(actionRunning) || sess.status === 'stopped'}
                        onClick={() => handleStopBot(sess)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] bg-[#0D0F14] px-3.5 py-2 text-xs font-semibold text-[#F4F4F5] hover:border-amber-400 disabled:opacity-40"
                      >
                        {actionRunning === 'stop' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Square className="h-3.5 w-3.5" />
                        )}
                        <span>إيقاف البوت</span>
                      </button>

                      {/* Reconnect */}
                      <button
                        type="button"
                        disabled={Boolean(actionRunning)}
                        onClick={() => handleReconnectBot(sess)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] bg-[#0D0F14] px-3.5 py-2 text-xs font-semibold text-[#F4F4F5] hover:border-[#D4AF37] disabled:opacity-50"
                      >
                        {actionRunning === 'reconnect' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCw className="h-3.5 w-3.5" />
                        )}
                        <span>إعادة الاتصال</span>
                      </button>

                      {/* Manage Bot Commands */}
                      <button
                        type="button"
                        onClick={() => toggleCommandsPanel(sess)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          commandsOpen
                            ? 'border-[#D4AF37] bg-[#D4AF37]/10 text-[#F2D57E]'
                            : 'border-[#2B2F3C] bg-[#0D0F14] text-[#D4D4D8] hover:border-[#D4AF37]'
                        }`}
                      >
                        <Terminal className="h-3.5 w-3.5" />
                        <span>إدارة أوامر البوت</span>
                      </button>

                      {/* View Error Logs */}
                      <button
                        type="button"
                        onClick={() => toggleLogsPanel(sess)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          logsOpen
                            ? 'border-[#D4AF37] bg-[#D4AF37]/10 text-[#F2D57E]'
                            : 'border-[#2B2F3C] bg-[#0D0F14] text-[#D4D4D8] hover:border-[#D4AF37]'
                        }`}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>عرض سجلات الأخطاء ({sess.error_logs?.length || 0})</span>
                      </button>

                      {/* Delete Session */}
                      {confirmDeleteId === sess.id ? (
                        <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-800/70 bg-red-950/30 p-1">
                          <button
                            type="button"
                            disabled={Boolean(actionRunning)}
                            onClick={() => handleDeleteSession(sess.id)}
                            className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-500"
                          >
                            {actionRunning === 'delete' ? 'جاري الحذف...' : 'تأكيد الحذف'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-md px-2 py-1 text-xs text-[#D4D4D8] hover:text-white"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(sess.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] bg-[#0D0F14] px-3.5 py-2 text-xs font-semibold text-red-300 hover:border-red-500/70"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>حذف الجلسة</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Commands Editor Drawer */}
                  {commandsOpen && (
                    <div className="rounded-xl border border-[#262934] bg-[#090A0D] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="font-display text-sm font-bold text-[#F4F4F5]">
                            إدارة أوامر البوت والرد التلقائي
                          </h4>
                          <p className="text-xs text-[#9CA3AF]">
                            يمكنك استخدام المتغير <code className="font-mono text-[#D4AF37]">{'{bot_name}'}</code> داخل نص الرد.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addCommandRow(sess.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-xs font-semibold text-[#F4F4F5] hover:border-[#D4AF37]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>أمر جديد</span>
                        </button>
                      </div>

                      {draftCommands.length === 0 ? (
                        <div className="text-xs text-[#9CA3AF]">
                          لا توجد أوامر مضافة حالياً. اضغط «أمر جديد» لإضافة قاعدة رد تلقائي.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {draftCommands.map((cmd, idx) => (
                            <div
                              key={idx}
                              className="grid grid-cols-1 gap-3 rounded-lg border border-[#1E212B] bg-[#111318] p-3 md:grid-cols-12 md:items-center"
                            >
                              <div className="md:col-span-3">
                                <input
                                  type="text"
                                  dir="ltr"
                                  value={cmd.trigger}
                                  onChange={(e) =>
                                    updateCommandDraft(sess.id, idx, { trigger: e.target.value })
                                  }
                                  placeholder="!ping"
                                  className="w-full rounded-md border border-[#262934] bg-[#090A0D] px-2.5 py-2 font-mono text-xs text-[#F4F4F5]"
                                />
                              </div>
                              <div className="md:col-span-6">
                                <input
                                  type="text"
                                  value={cmd.response}
                                  onChange={(e) =>
                                    updateCommandDraft(sess.id, idx, { response: e.target.value })
                                  }
                                  placeholder="نص الرد التلقائي للبوت..."
                                  className="w-full rounded-md border border-[#262934] bg-[#090A0D] px-2.5 py-2 text-xs text-[#F4F4F5]"
                                />
                              </div>
                              <div className="md:col-span-3 flex items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-1.5 text-xs text-[#D4D4D8] cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={cmd.enabled}
                                    onChange={(e) =>
                                      updateCommandDraft(sess.id, idx, { enabled: e.target.checked })
                                    }
                                    className="accent-[#D4AF37]"
                                  />
                                  <span>مفعل</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => removeCommandRow(sess.id, idx)}
                                  className="rounded-md p-1.5 text-red-400 hover:bg-red-950/30"
                                  aria-label="حذف الأمر"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={actionRunning === 'commands'}
                          onClick={() => handleSaveCommands(sess)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D] hover:bg-[#E5C158] disabled:opacity-50"
                        >
                          {actionRunning === 'commands' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )}
                          <span>حفظ أوامر البوت</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Error & Activity Logs Viewer */}
                  {logsOpen && (
                    <div className="rounded-xl border border-[#262934] bg-[#090A0D] p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="font-display text-sm font-bold text-[#F4F4F5]">
                          سجلات الأخطاء والنشاط
                        </h4>
                        <span className="text-xs text-[#71717A]">
                          آخر {sess.error_logs?.length || 0} أحداث
                        </span>
                      </div>
                      {!sess.error_logs || sess.error_logs.length === 0 ? (
                        <p className="text-xs text-[#9CA3AF]">لا توجد أخطاء أو سجلات مسجلة حتى الآن.</p>
                      ) : (
                        <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                          {[...sess.error_logs].reverse().map((log, idx) => (
                            <div
                              key={idx}
                              className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#1B1E27] bg-[#111318] px-3 py-2 text-xs"
                            >
                              <div className="flex items-start gap-2">
                                <span
                                  className={`mt-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    log.level === 'error'
                                      ? 'bg-red-950 text-red-300'
                                      : log.level === 'warn'
                                        ? 'bg-amber-950 text-amber-300'
                                        : 'bg-[#1D2029] text-[#D4AF37]'
                                  }`}
                                >
                                  {log.level === 'error'
                                    ? 'خطأ'
                                    : log.level === 'warn'
                                      ? 'تحذير'
                                      : 'حدث'}
                                </span>
                                <span className="text-[#E4E4E7]">{log.message}</span>
                              </div>
                              <span className="font-mono text-[11px] text-[#71717A]" dir="ltr">
                                {formatArabicDateTime(log.time)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
