import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  Ban,
  Bell,
  Briefcase,
  CheckCircle2,
  Code2,
  CreditCard,
  Database,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  FolderPlus,
  Layers,
  Lock,
  LogOut,
  Mail,
  Newspaper,
  Play,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Square,
  Terminal,
  Ticket,
  Trash2,
  Upload,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { apiFetch, setMemoryDevToken } from '../api/client';
import type {
  BotCommandRule,
  DevOverview,
  PaymentMethod,
  PostItem,
  Project,
  ServiceItem,
  SupportTicket,
  TicketReply,
  WhatsAppSession,
} from '../types';
import { sendViaEmailJs, type EmailJsDispatchPayload } from '../utils/emailjs';
import { formatPriceLabel, getBotStatusLabel, getTicketStatusLabel } from '../utils/validation';
import { DevIdeWorkspace } from './DevIdeWorkspace';

interface DevPortalPageProps {
  onPublicCatalogChanged: () => void;
}

type DevTab =
  | 'overview'
  | 'developers'
  | 'add-project'
  | 'ide'
  | 'projects'
  | 'posts-services'
  | 'payments'
  | 'tickets'
  | 'users'
  | 'whatsapp'
  | 'logs'
  | 'settings';

const PROJECT_CATEGORIES = [
  'بوتات واتساب',
  'أتمتة',
  'أدوات برمجية',
  'سكربتات بايثون',
  'مشاريع ويب',
];

const STARTER_WHATSAPP_BOT_CODE = `const fs = require('fs');
const path = require('path');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  delay,
  DisconnectReason,
  Browsers,
} = require('@whiskeysockets/baileys');

const phone = (process.env.PHONE_NUMBER || '').replace(/\\D/g, '');
const method = (process.env.METHOD || 'code').toLowerCase();
const userId = process.env.USER_ID || '0';
const projectId = process.env.PROJECT_ID || '0';

async function startBot() {
  const sessionDir = path.join(__dirname, 'sessions', \`\${userId}_\${projectId}\`);
  if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  const { version } = await fetchLatestWaWebVersion({}).catch(() => ({ version: [2, 3000, 1042466098] }));

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    version,
    syncFullHistory: false,
    markOnlineOnConnect: false,
  });

  sock.ev.on('creds.update', saveCreds);
  let pairingRequested = false;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (method === 'code' && qr && !sock.authState.creds.registered && !pairingRequested) {
      pairingRequested = true;
      await delay(1500);
      try {
        const code = await sock.requestPairingCode(phone);
        console.log('PAIRING_CODE: ' + code);
      } catch (err) {
        console.error('PAIRING_ERROR:', err?.message || err);
        pairingRequested = false;
      }
    }

    if (method === 'qr' && qr) {
      console.log('QR_CODE: ' + qr);
    }

    if (connection === 'open') {
      console.log('STATUS: active');
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        console.log('STATUS: logged_out');
      } else {
        console.log('STATUS: reconnecting');
        await delay(3000);
        startBot();
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      if (!msg.message) continue;
      const chatJid = msg.key.remoteJid;
      const text = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim();
      if (text === '!ping') {
        await sock.sendMessage(chatJid, { text: \`البوت يعمل بنجاح (User: \${userId}, Project: \${projectId})\` }, { quoted: msg });
      }
    }
  });
}

startBot();
`;

export function DevPortalPage({ onPublicCatalogChanged }: DevPortalPageProps) {
  const [authStatus, setAuthStatus] = useState<{
    mode: 'env' | 'claimed' | 'unclaimed';
    authenticated: boolean;
    actorEmail: string | null;
    actorName?: string | null;
    role?: 'super_admin' | 'admin' | null;
    developerId?: number | null;
    twoFactorEnabled?: boolean;
  } | null>(null);
  const [loginName, setLoginName] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPasscode, setLoginPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [tab, setTab] = useState<DevTab>('overview');
  const [overview, setOverview] = useState<DevOverview | null>(null);
  const [ideProjectId, setIdeProjectId] = useState<number>(0);
  const [toast, setToast] = useState('');
  const [err, setErr] = useState('');

  // Guided Add / Edit Project Wizard (Steps 1 -> 2 -> 3)
  const [projectStep, setProjectStep] = useState<1 | 2 | 3>(1);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [pTitle, setPTitle] = useState('');
  const [pCategory, setPCategory] = useState('بوتات واتساب');
  const [pBotName, setPBotName] = useState('');
  const [pCover, setPCover] = useState('');
  const [pVideo, setPVideo] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pFeatures, setPFeatures] = useState('');
  const [pGuide, setPGuide] = useState('');
  const [pCommandsGuide, setPCommandsGuide] = useState('');
  const [pBotCode, setPBotCode] = useState('');
  const [pIsPaid, setPIsPaid] = useState(false);
  const [pPrice, setPPrice] = useState('0');
  const [pCurrency, setPCurrency] = useState('EGP');

  // Posts CRUD State
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [postTitle, setPostTitle] = useState('');
  const [postDesc, setPostDesc] = useState('');
  const [postImage, setPostImage] = useState('');
  const [postPublished, setPostPublished] = useState(true);

  // Services CRUD State
  const [editingServiceId, setEditingServiceId] = useState<number | null>(null);
  const [srvTitle, setSrvTitle] = useState('');
  const [srvCategory, setSrvCategory] = useState('بوتات واتساب');
  const [srvPriceLabel, setSrvPriceLabel] = useState('حسب الطلب');
  const [srvDesc, setSrvDesc] = useState('');
  const [srvVisible, setSrvVisible] = useState(true);

  // Payment methods & proof preview
  const [pmName, setPmName] = useState('');
  const [pmAccount, setPmAccount] = useState('');
  const [pmInstructions, setPmInstructions] = useState('');
  const [editingPm, setEditingPm] = useState<PaymentMethod | null>(null);
  const [previewProofUrl, setPreviewProofUrl] = useState('');
  const [rejectNoteMap, setRejectNoteMap] = useState<Record<number, string>>({});

  // Ticket detail panel
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [ticketReplies, setTicketReplies] = useState<TicketReply[]>([]);
  const [ticketReplyText, setTicketReplyText] = useState('');
  const [ticketReplyStatus, setTicketReplyStatus] = useState('replied');

  // WhatsApp Dev Management
  const [waLogsSession, setWaLogsSession] = useState<WhatsAppSession | null>(null);
  const [waCmdSession, setWaCmdSession] = useState<WhatsAppSession | null>(null);
  const [waCmdList, setWaCmdList] = useState<BotCommandRule[]>([]);

  // Notification broadcast
  const [notifTarget, setNotifTarget] = useState('all');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');

  // Settings & 2FA
  const [siteName, setSiteName] = useState('');
  const [siteTagline, setSiteTagline] = useState('');
  const [devName, setDevName] = useState('');
  const [devTitle, setDevTitle] = useState('');
  const [devBio, setDevBio] = useState('');
  const [supportHours, setSupportHours] = useState('');
  const [emailSenderName, setEmailSenderName] = useState('');
  // Super Admin Developer Management & User Deletion state
  const [newDevName, setNewDevName] = useState('');
  const [newDevEmail, setNewDevEmail] = useState('');
  const [newDevPassword, setNewDevPassword] = useState('');
  const [newDevRole, setNewDevRole] = useState<'admin' | 'super_admin'>('admin');
  const [confirmDeleteDevId, setConfirmDeleteDevId] = useState<number | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<number | null>(null);
  const [testEmailTo, setTestEmailTo] = useState('');

  // 2FA Setup
  const [tfaSetupData, setTfaSetupData] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [tfaConfirmCode, setTfaConfirmCode] = useState('');
  const [tfaDisableCode, setTfaDisableCode] = useState('');

  const checkStatus = async () => {
    try {
      const res = await apiFetch<{
        mode: 'env' | 'claimed' | 'unclaimed';
        authenticated: boolean;
        actorEmail: string | null;
        actorName?: string | null;
        role?: 'super_admin' | 'admin' | null;
        developerId?: number | null;
        twoFactorEnabled?: boolean;
      }>('/api/dev/auth/status', { isDev: true });
      setAuthStatus(res);
      if (res.authenticated) {
        await loadOverview();
      }
    } catch {
      // ignore
    }
  };

  const loadOverview = async () => {
    try {
      const data = await apiFetch<DevOverview>('/api/dev/overview', { isDev: true });
      setOverview(data);
      if (!ideProjectId && data.projects.length > 0) {
        setIdeProjectId(data.projects[0].id);
      }
      setSiteName(data.settings.site_name || '');
      setSiteTagline(data.settings.site_tagline || '');
      setDevName(data.settings.developer_name || '');
      setDevTitle(data.settings.developer_title || '');
      setDevBio(data.settings.developer_bio || '');
      setSupportHours(data.settings.support_hours || '');
      setEmailSenderName(data.emailStatus.senderName || 'MOHAMMED EL ARABY');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تحميل بيانات لوحة المطور');
    }
  };

  useEffect(() => {
    checkStatus();
  }, []);

  const handleClaim = async (e: FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError('');
    try {
      const res = await apiFetch<{ authenticated: boolean; actorEmail: string; token: string }>(
        '/api/dev/auth/claim',
        {
          method: 'POST',
          body: JSON.stringify({
            name: loginName.trim() || 'MOHAMMED EL ARABY',
            email: loginEmail,
            passcode: loginPasscode,
            confirmPasscode,
          }),
        }
      );
      setMemoryDevToken(res.token);
      setLoginPasscode('');
      setConfirmPasscode('');
      await checkStatus();
    } catch (eObj) {
      setAuthError(eObj instanceof Error ? eObj.message : 'تعذر إعداد كلمة مرور المطور');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDevLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError('');
    try {
      const res = await apiFetch<{ authenticated: boolean; actorEmail: string; token: string }>(
        '/api/dev/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: loginEmail,
            passcode: loginPasscode,
            totpCode: totpCode.trim() || undefined,
          }),
        }
      );
      setMemoryDevToken(res.token);
      setLoginPasscode('');
      setTotpCode('');
      setRequiresTwoFactor(false);
      await checkStatus();
    } catch (eObj) {
      const msg = eObj instanceof Error ? eObj.message : 'بيانات الدخول غير صحيحة';
      if (msg.includes('2FA') || msg.includes('الثنائي')) {
        setRequiresTwoFactor(true);
      }
      setAuthError(msg);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDevLogout = async () => {
    await apiFetch('/api/dev/auth/logout', { method: 'POST', isDev: true });
    setMemoryDevToken('');
    setOverview(null);
    setTab('overview');
    setToast('');
    setErr('');
    setAuthError('');
    setRequiresTwoFactor(false);
    setTotpCode('');
    await checkStatus();
  };

  const handleUploadMedia = async (file: File | undefined, kind: 'cover' | 'video' | 'post') => {
    if (!file) return;
    setErr('');
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiFetch<{ url: string }>(`/api/dev/projects/upload-media?kind=${kind}`, {
        method: 'POST',
        isDev: true,
        body: fd,
      });
      if (kind === 'cover') setPCover(res.url);
      else if (kind === 'post') setPostImage(res.url);
      else setPVideo(res.url);
      setToast(
        kind === 'cover'
          ? 'تم رفع صورة المشروع بنجاح'
          : kind === 'post'
            ? 'تم رفع صورة البوست بنجاح'
            : 'تم رفع فيديو الشرح بنجاح'
      );
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'فشل رفع الملف');
    }
  };

  const resetProjectForm = () => {
    setEditingId(null);
    setProjectStep(1);
    setPTitle('');
    setPCategory('بوتات واتساب');
    setPBotName('');
    setPCover('');
    setPVideo('');
    setPDesc('');
    setPFeatures('');
    setPGuide('');
    setPCommandsGuide('');
    setPBotCode('');
    setPIsPaid(false);
    setPPrice('0');
    setPCurrency('EGP');
  };

  const openAddProjectWizard = () => {
    resetProjectForm();
    setTab('add-project');
  };

  const startEditProject = (p: Project, initialStep: 1 | 2 | 3 = 1) => {
    setEditingId(p.id);
    setIdeProjectId(p.id);
    setProjectStep(initialStep);
    setPTitle(p.title);
    setPCategory(p.category);
    setPBotName(p.bot_name);
    setPCover(p.cover_image);
    setPVideo(p.video_url);
    setPDesc(p.description);
    setPFeatures(p.features.join('\n'));
    setPGuide(p.usage_guide);
    setPCommandsGuide(p.commands_guide || '');
    setPBotCode(p.bot_code || '');
    setPIsPaid(p.is_paid);
    setPPrice(String(p.price));
    setPCurrency(p.currency);
    setTab('add-project');
  };

  const handleSaveStep1AndOpenTerminal = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setToast('');
    try {
      const payload = {
        title: pTitle,
        category: pCategory,
        bot_name: pBotName,
        cover_image: pCover,
        description: pDesc,
        bot_code: pBotCode,
        status: editingId ? undefined : 'draft',
      };
      if (editingId) {
        await apiFetch(`/api/dev/projects/${editingId}`, {
          method: 'PATCH',
          isDev: true,
          body: JSON.stringify(payload),
        });
        setIdeProjectId(editingId);
      } else {
        const created = await apiFetch<{ project: Project }>('/api/dev/projects', {
          method: 'POST',
          isDev: true,
          body: JSON.stringify(payload),
        });
        setEditingId(created.project.id);
        setIdeProjectId(created.project.id);
      }
      await loadOverview();
      onPublicCatalogChanged();
      setProjectStep(2);
      setToast('تم حفظ بيانات المشروع وكود البوت المستقل وفتح بيئة MOHAMED TERMINAL');
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حفظ البيانات الأساسية');
    }
  };

  const handleSaveProject = async (mode: 'save' | 'activate' | 'publish') => {
    setErr('');
    setToast('');
    if (!pTitle.trim() || !pBotName.trim() || !pDesc.trim()) {
      setErr('يرجى استكمال اسم المشروع واسم البوت والوصف قبل الحفظ أو النشر');
      return;
    }
    try {
      const targetStatus = mode === 'publish' ? 'published' : 'draft';
      const payload = {
        title: pTitle,
        category: pCategory,
        bot_name: pBotName,
        cover_image: pCover,
        video_url: pVideo,
        description: pDesc,
        features: pFeatures,
        usage_guide: pGuide,
        commands_guide: pCommandsGuide,
        bot_code: pBotCode,
        is_paid: pIsPaid,
        price: Number(pPrice || 0),
        currency: pCurrency,
        status: mode === 'save' ? undefined : targetStatus,
        is_active: mode === 'activate' || mode === 'publish' ? true : undefined,
      };

      if (editingId) {
        await apiFetch(`/api/dev/projects/${editingId}`, {
          method: 'PATCH',
          isDev: true,
          body: JSON.stringify(payload),
        });
      } else {
        const created = await apiFetch<{ project: Project }>('/api/dev/projects', {
          method: 'POST',
          isDev: true,
          body: JSON.stringify({ ...payload, status: targetStatus }),
        });
        setEditingId(created.project.id);
        setIdeProjectId(created.project.id);
      }
      setToast(
        mode === 'publish'
          ? 'تم نشر المشروع وكود البوت المستقل بنجاح وأصبح ظاهراً للزوار'
          : mode === 'activate'
            ? 'تم تفعيل المشروع وحفظ بياناته وكوده بنجاح'
            : 'تم حفظ بيانات المشروع وكود البوت المستقل'
      );
      await loadOverview();
      onPublicCatalogChanged();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حفظ المشروع');
    }
  };

  const handleToggleProjectStatus = async (p: Project, newStatus: 'published' | 'hidden') => {
    await apiFetch(`/api/dev/projects/${p.id}`, {
      method: 'PATCH',
      isDev: true,
      body: JSON.stringify({ status: newStatus }),
    });
    setToast(newStatus === 'published' ? `تم نشر "${p.title}"` : `تم إخفاء "${p.title}"`);
    await loadOverview();
    onPublicCatalogChanged();
  };

  const handleDeleteProject = async (id: number) => {
    await apiFetch(`/api/dev/projects/${id}`, { method: 'DELETE', isDev: true });
    if (editingId === id) resetProjectForm();
    setToast('تم حذف المشروع');
    await loadOverview();
    onPublicCatalogChanged();
  };

  // Posts CRUD
  const resetPostForm = () => {
    setEditingPostId(null);
    setPostTitle('');
    setPostDesc('');
    setPostImage('');
    setPostPublished(true);
  };

  const handleSavePost = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setToast('');
    try {
      if (editingPostId) {
        await apiFetch(`/api/dev/posts/${editingPostId}`, {
          method: 'PATCH',
          isDev: true,
          body: JSON.stringify({
            title: postTitle,
            description: postDesc,
            image_url: postImage,
            is_published: postPublished,
          }),
        });
        setToast('تم تحديث البوست بنجاح');
      } else {
        await apiFetch('/api/dev/posts', {
          method: 'POST',
          isDev: true,
          body: JSON.stringify({
            title: postTitle,
            description: postDesc,
            image_url: postImage,
            is_published: postPublished,
          }),
        });
        setToast('تم نشر البوست الجديد وظهوره للزوار');
      }
      resetPostForm();
      await loadOverview();
      onPublicCatalogChanged();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حفظ البوست');
    }
  };

  const handleTogglePost = async (post: PostItem) => {
    await apiFetch(`/api/dev/posts/${post.id}`, {
      method: 'PATCH',
      isDev: true,
      body: JSON.stringify({ is_published: !post.is_published }),
    });
    await loadOverview();
    onPublicCatalogChanged();
  };

  const handleDeletePost = async (id: number) => {
    await apiFetch(`/api/dev/posts/${id}`, { method: 'DELETE', isDev: true });
    if (editingPostId === id) resetPostForm();
    setToast('تم حذف البوست');
    await loadOverview();
    onPublicCatalogChanged();
  };

  // Services CRUD
  const resetServiceForm = () => {
    setEditingServiceId(null);
    setSrvTitle('');
    setSrvCategory('بوتات واتساب');
    setSrvPriceLabel('حسب الطلب');
    setSrvDesc('');
    setSrvVisible(true);
  };

  const handleSaveService = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setToast('');
    try {
      if (editingServiceId) {
        await apiFetch(`/api/dev/services/${editingServiceId}`, {
          method: 'PATCH',
          isDev: true,
          body: JSON.stringify({
            title: srvTitle,
            category: srvCategory,
            price_label: srvPriceLabel,
            description: srvDesc,
            is_visible: srvVisible,
          }),
        });
        setToast('تم تحديث الخدمة بنجاح');
      } else {
        await apiFetch('/api/dev/services', {
          method: 'POST',
          isDev: true,
          body: JSON.stringify({
            title: srvTitle,
            category: srvCategory,
            price_label: srvPriceLabel,
            description: srvDesc,
            is_visible: srvVisible,
          }),
        });
        setToast('تمت إضافة الخدمة الجديدة وظهورها للمستخدمين');
      }
      resetServiceForm();
      await loadOverview();
      onPublicCatalogChanged();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حفظ الخدمة');
    }
  };

  const handleToggleService = async (srv: ServiceItem) => {
    await apiFetch(`/api/dev/services/${srv.id}`, {
      method: 'PATCH',
      isDev: true,
      body: JSON.stringify({ is_visible: !srv.is_visible }),
    });
    await loadOverview();
    onPublicCatalogChanged();
  };

  const handleDeleteService = async (id: number) => {
    await apiFetch(`/api/dev/services/${id}`, { method: 'DELETE', isDev: true });
    if (editingServiceId === id) resetServiceForm();
    setToast('تم حذف الخدمة');
    await loadOverview();
    onPublicCatalogChanged();
  };

  // Payments & Methods
  const handleReviewPayment = async (paymentId: number, decision: 'approved' | 'rejected') => {
    setErr('');
    setToast('');
    const res = await apiFetch<{ ok: boolean; emailDispatch?: EmailJsDispatchPayload }>(
      `/api/dev/payments/${paymentId}/review`,
      {
        method: 'POST',
        isDev: true,
        body: JSON.stringify({ decision, adminNote: rejectNoteMap[paymentId] || '' }),
      }
    );
    if (res.emailDispatch) {
      sendViaEmailJs(res.emailDispatch).catch(() => {});
    }
    setToast(decision === 'approved' ? 'تم قبول الدفع ومنح المستخدم صلاحية الوصول' : 'تم رفض طلب الدفع');
    await loadOverview();
  };

  const handleAddPaymentMethod = async (e: FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/dev/payment-methods', {
      method: 'POST',
      isDev: true,
      body: JSON.stringify({
        name: pmName,
        account_number: pmAccount,
        instructions: pmInstructions,
      }),
    });
    setPmName('');
    setPmAccount('');
    setPmInstructions('');
    setToast('تمت إضافة وسيلة الدفع');
    await loadOverview();
    onPublicCatalogChanged();
  };

  const handleSaveEditedPaymentMethod = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPm) return;
    await apiFetch(`/api/dev/payment-methods/${editingPm.id}`, {
      method: 'PATCH',
      isDev: true,
      body: JSON.stringify({
        name: editingPm.name,
        account_number: editingPm.account_number,
        instructions: editingPm.instructions,
        is_active: editingPm.is_active,
      }),
    });
    setEditingPm(null);
    setToast('تم تحديث بيانات وسيلة الدفع');
    await loadOverview();
    onPublicCatalogChanged();
  };

  const handleTogglePaymentMethod = async (id: number, currentActive: number) => {
    await apiFetch(`/api/dev/payment-methods/${id}`, {
      method: 'PATCH',
      isDev: true,
      body: JSON.stringify({ is_active: currentActive ? 0 : 1 }),
    });
    await loadOverview();
    onPublicCatalogChanged();
  };

  const handleDeletePaymentMethod = async (id: number) => {
    await apiFetch(`/api/dev/payment-methods/${id}`, { method: 'DELETE', isDev: true });
    setToast('تم حذف أو تعطيل وسيلة الدفع');
    await loadOverview();
    onPublicCatalogChanged();
  };

  // Tickets
  const handleOpenDevTicket = async (id: number) => {
    const res = await apiFetch<{ ticket: SupportTicket; replies: TicketReply[] }>(
      `/api/dev/tickets/${id}`,
      { isDev: true }
    );
    setActiveTicket(res.ticket);
    setTicketReplies(res.replies);
    setTicketReplyStatus(res.ticket.status === 'new' ? 'replied' : res.ticket.status);
  };

  const handleReplyDevTicket = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !ticketReplyText.trim()) return;
    const res = await apiFetch<{ replies: TicketReply[]; emailDispatch?: EmailJsDispatchPayload }>(
      `/api/dev/tickets/${activeTicket.id}/reply`,
      {
        method: 'POST',
        isDev: true,
        body: JSON.stringify({ message: ticketReplyText, status: ticketReplyStatus }),
      }
    );
    setTicketReplies(res.replies);
    setTicketReplyText('');
    setActiveTicket({ ...activeTicket, status: ticketReplyStatus as SupportTicket['status'] });
    let mailSent = false;
    if (res.emailDispatch) {
      try {
        await sendViaEmailJs(res.emailDispatch);
        mailSent = true;
      } catch {
        mailSent = false;
      }
    }
    setToast(mailSent ? 'تم إرسال الرد وإشعار البريد الإلكتروني عبر EmailJS' : 'تم حفظ الرد وإشعار المستخدم داخل المنصة');
    await loadOverview();
  };

  const handleChangeTicketStatus = async (id: number, status: string) => {
    await apiFetch(`/api/dev/tickets/${id}/status`, {
      method: 'PATCH',
      isDev: true,
      body: JSON.stringify({ status }),
    });
    setToast(`تم تحديث حالة التذكرة إلى: ${getTicketStatusLabel(status)}`);
    await loadOverview();
    if (activeTicket?.id === id) {
      setActiveTicket({ ...activeTicket, status: status as SupportTicket['status'] });
    }
  };

  // WhatsApp Dev Controls
  const handleDevWaAction = async (id: number, action: 'start' | 'stop' | 'reconnect') => {
    setErr('');
    setToast('');
    try {
      await apiFetch(`/api/dev/whatsapp/${id}/${action}`, { method: 'POST', isDev: true });
      setToast(
        action === 'start'
          ? 'تم إرسال أمر تشغيل البوت'
          : action === 'stop'
            ? 'تم إيقاف البوت'
            : 'تم طلب إعادة اتصال الجلسة'
      );
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر تنفيذ إجراء واتساب');
    }
  };

  const handleSaveDevWaCommands = async () => {
    if (!waCmdSession) return;
    await apiFetch(`/api/dev/whatsapp/${waCmdSession.id}/commands`, {
      method: 'PUT',
      isDev: true,
      body: JSON.stringify({ commands: waCmdList }),
    });
    setToast('تم تحديث أوامر البوت بنجاح');
    setWaCmdSession(null);
    await loadOverview();
  };

  const handleDeleteDevWaSession = async (id: number) => {
    await apiFetch(`/api/dev/whatsapp/${id}`, { method: 'DELETE', isDev: true });
    setToast('تم حذف جلسة البوت وإتلاف مفاتيحها');
    await loadOverview();
  };

  // Developers Management (Super Admin only)
  const handleCreateDeveloper = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setToast('');
    try {
      await apiFetch('/api/dev/developers', {
        method: 'POST',
        isDev: true,
        body: JSON.stringify({
          name: newDevName,
          email: newDevEmail,
          password: newDevPassword,
          role: newDevRole,
        }),
      });
      setNewDevName('');
      setNewDevEmail('');
      setNewDevPassword('');
      setNewDevRole('admin');
      setToast('تم إنشاء حساب المطور بنجاح وتشفير كلمة المرور');
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر إنشاء حساب المطور');
    }
  };

  const handleToggleDeveloperActive = async (devId: number, isActive: boolean) => {
    setErr('');
    setToast('');
    try {
      await apiFetch(`/api/dev/developers/${devId}`, {
        method: 'PATCH',
        isDev: true,
        body: JSON.stringify({ is_active: isActive ? 1 : 0 }),
      });
      setToast(isActive ? 'تم تفعيل حساب المطور' : 'تم إيقاف حساب المطور وإغلاق جلساته');
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر تحديث حالة المطور');
    }
  };

  const handleDeleteDeveloper = async (devId: number) => {
    setErr('');
    setToast('');
    try {
      await apiFetch(`/api/dev/developers/${devId}`, {
        method: 'DELETE',
        isDev: true,
      });
      setConfirmDeleteDevId(null);
      setToast('تم حذف حساب المطور بنجاح');
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حذف حساب المطور');
    }
  };

  // Users & Notifications
  const handleToggleUser = async (userId: number, patch: { is_active?: number; email_verified?: number }) => {
    setErr('');
    setToast('');
    try {
      await apiFetch(`/api/dev/users/${userId}`, {
        method: 'PATCH',
        isDev: true,
        body: JSON.stringify(patch),
      });
      if (patch.is_active !== undefined) {
        setToast(patch.is_active ? 'تم إلغاء حظر المستخدم بنجاح' : 'تم حظر المستخدم وإغلاق جلساته');
      } else {
        setToast('تم تحديث حالة توثيق البريد');
      }
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر تحديث بيانات المستخدم');
    }
  };

  const handleDeleteUser = async (userId: number) => {
    setErr('');
    setToast('');
    try {
      await apiFetch(`/api/dev/users/${userId}`, {
        method: 'DELETE',
        isDev: true,
      });
      setConfirmDeleteUserId(null);
      setToast('تم حذف المستخدم وجميع بياناته وجلساته نهائياً');
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حذف المستخدم');
    }
  };

  const handleSendNotification = async (e: FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/dev/notifications/send', {
      method: 'POST',
      isDev: true,
      body: JSON.stringify({ userId: notifTarget, title: notifTitle, body: notifBody }),
    });
    setNotifTitle('');
    setNotifBody('');
    setToast('تم إرسال الإشعار بنجاح');
  };

  // Settings & 2FA
  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setToast('');
    try {
      await apiFetch('/api/dev/settings', {
        method: 'PATCH',
        isDev: true,
        body: JSON.stringify({
          site_name: siteName,
          site_tagline: siteTagline,
          developer_name: devName,
          developer_title: devTitle,
          developer_bio: devBio,
          support_hours: supportHours,
          email_sender_name: emailSenderName,
        }),
      });
      setToast('تم حفظ إعدادات المنصة والأمان بنجاح');
      await loadOverview();
      onPublicCatalogChanged();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر حفظ الإعدادات');
    }
  };

  const handleStart2faSetup = async () => {
    setErr('');
    const res = await apiFetch<{ secret: string; qrDataUrl: string }>('/api/dev/auth/2fa/setup', {
      method: 'POST',
      isDev: true,
    });
    setTfaSetupData(res);
  };

  const handleEnable2fa = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/dev/auth/2fa/enable', {
        method: 'POST',
        isDev: true,
        body: JSON.stringify({ code: tfaConfirmCode }),
      });
      setTfaSetupData(null);
      setTfaConfirmCode('');
      setToast('تم تفعيل المصادقة الثنائية (2FA) لحماية لوحة المطور');
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'رمز التحقق غير صحيح');
    }
  };

  const handleDisable2fa = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/dev/auth/2fa/disable', {
        method: 'POST',
        isDev: true,
        body: JSON.stringify({ code: tfaDisableCode }),
      });
      setTfaDisableCode('');
      setToast('تم تعطيل المصادقة الثنائية');
      await loadOverview();
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'رمز التحقق غير صحيح');
    }
  };

  const handleTestEmail = async () => {
    setErr('');
    setToast('');
    try {
      const res = await apiFetch<{ emailDispatch: EmailJsDispatchPayload }>('/api/dev/settings/test-email', {
        method: 'POST',
        isDev: true,
        body: JSON.stringify({ toEmail: testEmailTo }),
      });
      await sendViaEmailJs(res.emailDispatch);
      setToast('تم إرسال رسالة الاختبار بنجاح عبر EmailJS.');
    } catch (eObj) {
      const msg =
        eObj instanceof Error
          ? eObj.message
          : typeof eObj === 'object' && eObj !== null && 'text' in eObj
            ? String((eObj as { text: unknown }).text)
            : 'فشل إرسال رسالة الاختبار عبر EmailJS';
      setErr(msg);
    }
  };

  const handleManualBackup = async () => {
    const res = await apiFetch<{ filename: string }>('/api/dev/backup', { method: 'POST', isDev: true });
    setToast(`تم إنشاء نسخة احتياطية لقاعدة البيانات: ${res.filename}`);
    await loadOverview();
  };

  if (!authStatus) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center text-sm text-[#9CA3AF]">
        جاري التحقق من جلسة المطور...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    const isUnclaimed = authStatus.mode === 'unclaimed';
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="rounded-xl border border-[#262934] bg-[#111318] p-7 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#D4AF37]">
              <ShieldCheck className="h-4 w-4" />
              <span>بوابة المطور السرية (/dev-portal)</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">
              {isUnclaimed ? 'تفعيل حساب المطور الأساسي (Super Admin)' : 'تسجيل دخول المطورين'}
            </h1>
            <p className="text-xs leading-relaxed text-[#9CA3AF]">
              {isUnclaimed
                ? 'أنشئ بيانات المطور الأساسي لأول مرة لحماية اللوحة السرية وإدارة فريق المطورين.'
                : 'الدخول محصور بالمطور الأساسي والمطورين الفرعيين المعتمدين عبر التحقق الخادمي.'}
            </p>
          </div>

          {authError && (
            <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
              {authError}
            </div>
          )}

          <form onSubmit={isUnclaimed ? handleClaim : handleDevLogin} className="space-y-4">
            {isUnclaimed && (
              <div className="space-y-1.5">
                <label htmlFor="dev-name" className="block text-xs text-[#D4D4D8]">
                  الاسم الكامل للمطور الأساسي
                </label>
                <input
                  id="dev-name"
                  type="text"
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  placeholder="MOHAMMED EL ARABY"
                  className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="dev-email" className="block text-xs text-[#D4D4D8]">
                البريد الإلكتروني الإداري
              </label>
              <input
                id="dev-email"
                type="email"
                required
                dir="ltr"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="mohamed0103455@gmail.com"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="dev-pass" className="block text-xs text-[#D4D4D8]">
                كلمة المرور السرية
              </label>
              <input
                id="dev-pass"
                type="password"
                required
                dir="ltr"
                value={loginPasscode}
                onChange={(e) => setLoginPasscode(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
              />
            </div>

            {isUnclaimed && (
              <div className="space-y-1.5">
                <label htmlFor="dev-pass2" className="block text-xs text-[#D4D4D8]">
                  تأكيد كلمة مرور المطور الأساسي
                </label>
                <input
                  id="dev-pass2"
                  type="password"
                  required
                  dir="ltr"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
                />
              </div>
            )}

            {!isUnclaimed && (requiresTwoFactor || authStatus.twoFactorEnabled) && (
              <div className="space-y-1.5">
                <label htmlFor="dev-totp" className="block text-xs text-[#D4AF37]">
                  رمز التحقق الثنائي (2FA - 6 أرقام)
                </label>
                <input
                  id="dev-totp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  dir="ltr"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full rounded-lg border border-[#D4AF37]/60 bg-[#0D0F14] px-3.5 py-2.5 font-mono text-center text-base tracking-[0.35em] text-[#F4F4F5]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] hover:bg-[#E5C158]"
            >
              {authLoading ? 'جاري التحقق...' : isUnclaimed ? 'تفعيل حساب المطور الأساسي' : 'دخول إلى لوحة التحكم'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const currentRole: 'super_admin' | 'admin' =
    overview?.developerProfile?.role || authStatus.role || 'admin';
  const isSuperAdmin = currentRole === 'super_admin';
  const currentActorName = overview?.developerProfile?.name || authStatus.actorName || authStatus.actorEmail;

  const sidebarItems: Array<{ key: DevTab; label: string; icon: typeof Activity }> = [
    { key: 'overview', label: 'نظرة عامة والنشاطات', icon: Activity },
    ...(isSuperAdmin
      ? [{ key: 'developers' as DevTab, label: 'إدارة المطورين', icon: ShieldCheck }]
      : []),
    { key: 'add-project', label: editingId ? 'تعديل / نشر مشروع' : '+ إضافة مشروع', icon: FolderPlus },
    { key: 'ide', label: 'Termux · MOHAMED TERMINAL', icon: Terminal },
    { key: 'projects', label: 'إدارة المشاريع', icon: Layers },
    { key: 'posts-services', label: 'البوستات والخدمات', icon: Newspaper },
    { key: 'tickets', label: 'تذاكر الدعم الفني', icon: Ticket },
    { key: 'whatsapp', label: 'إدارة بوتات واتساب', icon: Smartphone },
    { key: 'payments', label: 'المدفوعات وفودافون كاش', icon: CreditCard },
    { key: 'users', label: 'إدارة المستخدمين', icon: Users },
    { key: 'logs', label: 'سجل العمليات (Logs)', icon: FileText },
    ...(isSuperAdmin
      ? [{ key: 'settings' as DevTab, label: 'الإعدادات والأمان (2FA)', icon: Settings }]
      : []),
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#22252E] bg-[#111318] p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#D4AF37]">
            <span>لوحة التحكم السرية · {currentActorName} ({authStatus.actorEmail})</span>
            <span
              data-testid="dev-role-badge"
              className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                isSuperAdmin
                  ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F2D57E]'
                  : 'border-[#2B2F3C] bg-[#161922] text-[#D4D4D8]'
              }`}
            >
              {isSuperAdmin ? 'Super Admin · المطور الأساسي' : 'Admin · مطور فرعي'}
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">مركز إدارة المنصة والبوتات</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openAddProjectWizard}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D] whitespace-nowrap shrink-0 hover:bg-[#E5C158]"
          >
            <Plus className="h-4 w-4" />
            <span>+ إضافة مشروع</span>
          </button>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={handleManualBackup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] px-3.5 py-2 text-xs text-[#D4D4D8] whitespace-nowrap shrink-0 hover:border-[#D4AF37]"
            >
              <Database className="h-3.5 w-3.5 text-[#D4AF37]" />
              <span>نسخ احتياطي</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDevLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] px-3.5 py-2 text-xs text-red-300 whitespace-nowrap shrink-0 hover:border-red-500"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>إغلاق الجلسة</span>
          </button>
        </div>
      </div>

      {toast && (
        <div className="rounded-lg border border-emerald-900/60 bg-emerald-950/30 p-3 text-xs text-emerald-300">
          {toast}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
          {err}
        </div>
      )}

      {/* Layout: Sidebar + Main Viewport */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1.5 rounded-xl border border-[#22252E] bg-[#111318] p-3 h-fit">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                data-testid={`dev-tab-${item.key}`}
                onClick={() => setTab(item.key)}
                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-right text-xs font-medium whitespace-nowrap transition-colors ${
                  active ? 'bg-[#D4AF37] text-[#090A0D] font-bold' : 'text-[#D4D4D8] hover:bg-[#171A22]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        <div className="lg:col-span-9 space-y-6">
          {/* 1. OVERVIEW TAB */}
          {overview && tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[
                  { label: 'عدد المستخدمين', value: overview.stats.totalUsers },
                  { label: 'عدد البوتات (واتساب)', value: overview.stats.totalBotsCount },
                  { label: 'عدد المشاريع', value: overview.stats.totalProjects },
                  { label: 'تذاكر الدعم الجديدة', value: overview.stats.newTicketsCount },
                  { label: 'طلبات الشراء', value: overview.stats.totalPaymentsCount },
                  { label: 'طلبات بانتظار المراجعة', value: overview.stats.pendingPaymentsCount },
                  { label: 'إجمالي المبيعات المعتمدة', value: `${overview.stats.totalRevenue} ج.م` },
                  { label: 'البوتات المتصلة حالياً', value: overview.stats.connectedBotsCount },
                ].map((stat, i) => (
                  <div key={i} className="rounded-xl border border-[#22252E] bg-[#111318] p-4 space-y-1">
                    <div className="text-xs text-[#9CA3AF]">{stat.label}</div>
                    <div className="font-display text-2xl font-bold text-[#F4F4F5] tabular-nums">{stat.value}</div>
                  </div>
                ))}
              </div>

              {/* Activity Notifications */}
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-[#D4AF37]" />
                    <h2 className="font-display text-lg font-bold text-[#F4F4F5]">إشعارات النشاطات الجديدة</h2>
                  </div>
                  <button
                    type="button"
                    onClick={openAddProjectWizard}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#D4AF37] px-3 py-1.5 text-xs font-bold text-[#090A0D]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>+ إضافة مشروع</span>
                  </button>
                </div>
                {overview.recentActivities.length === 0 ? (
                  <p className="text-xs text-[#9CA3AF]">لا توجد نشاطات حديثة حالياً.</p>
                ) : (
                  <div className="divide-y divide-[#1A1D26]">
                    {overview.recentActivities.map((act) => (
                      <div key={act.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                        <div>
                          <div className="font-semibold text-[#F4F4F5]">{act.title}</div>
                          <div className="text-[#9CA3AF]">{act.details}</div>
                        </div>
                        <span className="font-mono text-[#6B7280] tabular-nums">{act.created_at}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Audit Log Preview */}
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-[#F4F4F5]">أحدث سجلات العمليات</h2>
                  <button
                    type="button"
                    onClick={() => setTab('logs')}
                    className="text-xs font-semibold text-[#D4AF37] hover:underline"
                  >
                    عرض السجل الكامل
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="border-b border-[#1E212B] text-[#9CA3AF]">
                      <tr>
                        <th className="px-3 py-2">الوقت</th>
                        <th className="px-3 py-2">الفاعل</th>
                        <th className="px-3 py-2">الصلاحية</th>
                        <th className="px-3 py-2">العملية</th>
                        <th className="px-3 py-2">التفاصيل</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A1D26]">
                      {overview.auditLogs.slice(0, 20).map((log) => (
                        <tr key={log.id}>
                          <td className="px-3 py-2 font-mono text-[#6B7280] tabular-nums">{log.created_at}</td>
                          <td className="px-3 py-2 text-[#D4D4D8]" dir="ltr">{log.actor_email}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-[#9CA3AF]">
                            {log.actor_role || 'user'}
                          </td>
                          <td className="px-3 py-2 font-mono text-[#D4AF37]">{log.action}</td>
                          <td className="px-3 py-2 text-[#A1A1AA]">{log.details || log.target_id}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 1B. SUPER ADMIN ONLY: DEVELOPERS & SUB-ADMINS TAB */}
          {overview && tab === 'developers' && isSuperAdmin && (
            <div className="space-y-6">
              <form
                onSubmit={handleCreateDeveloper}
                data-testid="add-developer-form"
                className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4"
              >
                <div className="flex items-center gap-2 border-b border-[#1E212B] pb-3">
                  <UserPlus className="h-5 w-5 text-[#D4AF37]" />
                  <div>
                    <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                      إضافة مطور جديد (صلاحية المطور الأساسي فقط)
                    </h2>
                    <p className="text-xs text-[#9CA3AF]">
                      يتم تشفير كلمة المرور تلقائياً قبل الحفظ في قاعدة البيانات، ولا يرى المطورون الفرعيون هذا القسم.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="new-dev-name" className="block text-xs text-[#D4D4D8]">الاسم</label>
                    <input
                      id="new-dev-name"
                      data-testid="new-dev-name"
                      type="text"
                      required
                      value={newDevName}
                      onChange={(e) => setNewDevName(e.target.value)}
                      placeholder="أحمد محمد"
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="new-dev-email" className="block text-xs text-[#D4D4D8]">البريد الإلكتروني</label>
                    <input
                      id="new-dev-email"
                      data-testid="new-dev-email"
                      type="email"
                      required
                      dir="ltr"
                      value={newDevEmail}
                      onChange={(e) => setNewDevEmail(e.target.value)}
                      placeholder="admin@elaraby.dev"
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="new-dev-pass" className="block text-xs text-[#D4D4D8]">كلمة المرور</label>
                    <input
                      id="new-dev-pass"
                      data-testid="new-dev-password"
                      type="password"
                      required
                      dir="ltr"
                      value={newDevPassword}
                      onChange={(e) => setNewDevPassword(e.target.value)}
                      placeholder="8 أحرف على الأقل مع أرقام"
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="new-dev-role" className="block text-xs text-[#D4D4D8]">الصلاحية (Role)</label>
                    <select
                      id="new-dev-role"
                      data-testid="new-dev-role"
                      value={newDevRole}
                      onChange={(e) => setNewDevRole(e.target.value === 'super_admin' ? 'super_admin' : 'admin')}
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    >
                      <option value="admin">مطور فرعي (Admin — إدارة المشاريع والمدفوعات والدعم)</option>
                      <option value="super_admin">مطور أساسي (Super Admin — صلاحيات كاملة)</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  data-testid="create-developer-btn"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-2.5 text-xs font-bold text-[#090A0D] hover:bg-[#E5C158]"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>إضافة وحفظ المطور</span>
                </button>
              </form>

              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                  قائمة المطورين المسجلين ({overview.developers?.length || 0})
                </h2>
                <div className="divide-y divide-[#1E212B]">
                  {(overview.developers || []).map((dev) => {
                    const isSelf = overview.developerProfile?.id === dev.id;
                    const isPrimarySuper = dev.id === 1 && dev.role === 'super_admin';
                    return (
                      <div
                        key={dev.id}
                        data-testid={`developer-row-${dev.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[#F4F4F5]">{dev.name}</span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                                dev.role === 'super_admin'
                                  ? 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#F2D57E]'
                                  : 'border-[#2B2F3C] bg-[#161922] text-[#D4D4D8]'
                              }`}
                            >
                              {dev.role === 'super_admin' ? 'Super Admin' : 'Admin (مطور فرعي)'}
                            </span>
                            {isSelf && (
                              <span className="rounded-md bg-emerald-950/60 border border-emerald-800/60 px-2 py-0.5 text-[10px] text-emerald-300">
                                حسابك الحالي
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[#9CA3AF]" dir="ltr">{dev.email}</div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isSelf || isPrimarySuper}
                            onClick={() => handleToggleDeveloperActive(dev.id, !dev.is_active)}
                            className={`rounded-lg border px-3 py-1.5 disabled:opacity-40 ${
                              dev.is_active
                                ? 'border-[#2B2F3C] text-[#D4D4D8] hover:border-amber-600'
                                : 'border-red-800 text-red-300'
                            }`}
                          >
                            {dev.is_active ? 'نشط (إيقاف)' : 'موقوف (تفعيل)'}
                          </button>

                          {!isSelf && !isPrimarySuper && (
                            confirmDeleteDevId === dev.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  data-testid={`confirm-delete-dev-${dev.id}`}
                                  onClick={() => handleDeleteDeveloper(dev.id)}
                                  className="rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white"
                                >
                                  تأكيد الحذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteDevId(null)}
                                  className="rounded-lg border border-[#2B2F3C] px-2.5 py-1.5 text-[#9CA3AF]"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                data-testid={`delete-dev-${dev.id}`}
                                onClick={() => setConfirmDeleteDevId(dev.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-900/60 px-3 py-1.5 text-red-300 hover:bg-red-950/30"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>حذف</span>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 2. GUIDED + ADD PROJECT WORKFLOW */}
          {tab === 'add-project' && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E212B] pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#F4F4F5]">
                    {editingId ? `إعداد المشروع: ${pTitle || 'مشروع محدد'}` : '+ إضافة مشروع جديد'}
                  </h2>
                  <p className="text-xs text-[#9CA3AF]">
                    البيانات الأساسية ← بيئة MOHAMED TERMINAL ← التفعيل والنشر على الموقع
                  </p>
                </div>
                {editingId && (
                  <button
                    type="button"
                    onClick={resetProjectForm}
                    className="text-xs text-[#D4AF37] hover:underline"
                  >
                    بدء مشروع جديد
                  </button>
                )}
              </div>

              {/* 3-Step Switcher */}
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-[#22252E] bg-[#0D0F14] p-1.5 text-xs">
                {[
                  { num: 1 as const, label: '1. بيانات المشروع والصورة' },
                  { num: 2 as const, label: '2. بيئة MOHAMED TERMINAL' },
                  { num: 3 as const, label: '3. التفعيل والنشر' },
                ].map((s) => (
                  <button
                    key={s.num}
                    type="button"
                    onClick={() => {
                      if (s.num > 1 && !editingId) {
                        setErr('احفظ بيانات الخطوة 1 أولاً لإنشاء مجلد المشروع وفتح MOHAMED TERMINAL');
                        return;
                      }
                      setProjectStep(s.num);
                    }}
                    className={`rounded-md py-2 px-3 font-semibold transition-colors ${
                      projectStep === s.num
                        ? 'bg-[#D4AF37] text-[#090A0D]'
                        : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {projectStep === 1 && (
                <form onSubmit={handleSaveStep1AndOpenTerminal} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor="p-title" className="block text-xs text-[#D4D4D8]">1. اسم المشروع</label>
                      <input
                        id="p-title"
                        type="text"
                        required
                        value={pTitle}
                        onChange={(e) => setPTitle(e.target.value)}
                        placeholder="مثال: بوت إدارة المجموعات الذكي"
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="p-bot" className="block text-xs text-[#D4D4D8]">2. اسم البوت</label>
                      <input
                        id="p-bot"
                        type="text"
                        required
                        value={pBotName}
                        onChange={(e) => setPBotName(e.target.value)}
                        placeholder="ElAraby Group Bot"
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="p-cat" className="block text-xs text-[#D4D4D8]">5. اختيار قسم المشروع</label>
                      <select
                        id="p-cat"
                        value={PROJECT_CATEGORIES.includes(pCategory) ? pCategory : '__custom'}
                        onChange={(e) => {
                          if (e.target.value !== '__custom') setPCategory(e.target.value);
                        }}
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      >
                        {PROJECT_CATEGORIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                        {!PROJECT_CATEGORIES.includes(pCategory) && (
                          <option value="__custom">{pCategory}</option>
                        )}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#D4D4D8]">4. رفع صورة المشروع</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          dir="ltr"
                          value={pCover}
                          onChange={(e) => setPCover(e.target.value)}
                          placeholder="/api/public-media/covers/..."
                          className="flex-1 rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                        />
                        <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] bg-[#161922] px-3 py-2 text-xs text-[#D4AF37] whitespace-nowrap shrink-0">
                          <Upload className="h-3.5 w-3.5" />
                          <span>رفع صورة</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="sr-only"
                            onChange={(e) => handleUploadMedia(e.target.files?.[0], 'cover')}
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="p-desc" className="block text-xs text-[#D4D4D8]">3. وصف المشروع</label>
                    <textarea
                      id="p-desc"
                      rows={3}
                      required
                      value={pDesc}
                      onChange={(e) => setPDesc(e.target.value)}
                      placeholder="اشرح فكرة المشروع والمهام التي ينفذها البوت..."
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>

                  {/* Dedicated Per-Project Bot Code Editor */}
                  <div className="space-y-2 rounded-xl border border-[#262934] bg-[#0B0D12] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <label htmlFor="p-bot-code" className="flex items-center gap-1.5 text-xs font-bold text-[#D4AF37]">
                          <Code2 className="h-4 w-4" />
                          <span>6. كود البوت المستقل لهذا المشروع (whatsapp.js)</span>
                        </label>
                        <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                          كل مشروع يمتلك كوده المستقل في قاعدة البيانات؛ يتم تمرير{' '}
                          <code className="font-mono text-[#E4E4E7]">PHONE_NUMBER</code> و{' '}
                          <code className="font-mono text-[#E4E4E7]">METHOD</code> (code / qr) و{' '}
                          <code className="font-mono text-[#E4E4E7]">USER_ID</code> و{' '}
                          <code className="font-mono text-[#E4E4E7]">PROJECT_ID</code> تلقائياً داخل Sandbox معزول لكل مستخدم.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPBotCode(STARTER_WHATSAPP_BOT_CODE)}
                        className="rounded-md border border-[#2B2F3C] bg-[#161922] px-3 py-1.5 text-[11px] font-semibold text-[#D4AF37] hover:border-[#D4AF37]"
                      >
                        إدراج قالب كود بوت واتساب جاهز
                      </button>
                    </div>
                    <textarea
                      id="p-bot-code"
                      data-testid="project-bot-code-editor"
                      rows={12}
                      dir="ltr"
                      spellCheck={false}
                      value={pBotCode}
                      onChange={(e) => setPBotCode(e.target.value)}
                      placeholder="// اكتب أو الصق كود whatsapp.js الخاص بهذا المشروع فقط..."
                      className="w-full rounded-lg border border-[#262934] bg-[#06070A] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[#E4E4E7] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 border-t border-[#1E212B] pt-4">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-2 rounded-lg border border-[#2B2F3C] bg-[#161922] px-5 py-2.5 text-sm font-semibold text-[#F4F4F5] hover:border-[#D4AF37]"
                    >
                      <Terminal className="h-4 w-4 text-[#D4AF37]" />
                      <span>حفظ وفتح بيئة MOHAMED TERMINAL</span>
                    </button>
                    <button
                      type="button"
                      data-testid="project-direct-publish-btn"
                      onClick={() => handleSaveProject('publish')}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D] hover:bg-[#E5C158]"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>حفظ ونشر المشروع مباشرة</span>
                    </button>
                  </div>
                </form>
              )}

              {projectStep === 2 && overview && (
                <div className="space-y-4">
                  <DevIdeWorkspace
                    projects={overview.projects}
                    selectedProjectId={editingId || ideProjectId}
                    onSelectProject={(id) => {
                      setIdeProjectId(id);
                      setEditingId(id);
                    }}
                    onProjectsChanged={loadOverview}
                  />
                  <div className="flex justify-between items-center border-t border-[#1E212B] pt-4">
                    <button
                      type="button"
                      onClick={() => setProjectStep(1)}
                      className="rounded-lg border border-[#2B2F3C] px-4 py-2 text-xs text-[#D4D4D8]"
                    >
                      العودة للبيانات الأساسية
                    </button>
                    <button
                      type="button"
                      onClick={() => setProjectStep(3)}
                      className="rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D] hover:bg-[#E5C158]"
                    >
                      الانتقال إلى التفعيل والنشر
                    </button>
                  </div>
                </div>
              )}

              {projectStep === 3 && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#D4D4D8]">رفع فيديو شرح المشروع</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          dir="ltr"
                          value={pVideo}
                          onChange={(e) => setPVideo(e.target.value)}
                          placeholder="رابط أو رفع MP4"
                          className="flex-1 rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                        />
                        <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] bg-[#161922] px-3 py-2 text-xs text-[#D4AF37] whitespace-nowrap shrink-0">
                          <Upload className="h-3.5 w-3.5" />
                          <span>رفع</span>
                          <input
                            type="file"
                            accept="video/mp4,video/webm"
                            className="sr-only"
                            onChange={(e) => handleUploadMedia(e.target.files?.[0], 'video')}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs text-[#D4D4D8]">نوع المشروع</label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setPIsPaid(false)}
                          className={`flex-1 rounded-lg border py-2 text-xs font-semibold ${
                            !pIsPaid ? 'border-[#D4AF37] bg-[#161922] text-[#D4AF37]' : 'border-[#262934] text-[#9CA3AF]'
                          }`}
                        >
                          مجاني
                        </button>
                        <button
                          type="button"
                          onClick={() => setPIsPaid(true)}
                          className={`flex-1 rounded-lg border py-2 text-xs font-semibold ${
                            pIsPaid ? 'border-[#D4AF37] bg-[#161922] text-[#D4AF37]' : 'border-[#262934] text-[#9CA3AF]'
                          }`}
                        >
                          مدفوع
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="p-price" className="block text-xs text-[#D4D4D8]">السعر ({pCurrency})</label>
                      <input
                        id="p-price"
                        type="number"
                        min={0}
                        disabled={!pIsPaid}
                        value={pPrice}
                        onChange={(e) => setPPrice(e.target.value)}
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5] disabled:opacity-40"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor="p-guide" className="block text-xs text-[#D4D4D8]">طريقة التثبيت والاستخدام</label>
                      <textarea
                        id="p-guide"
                        rows={4}
                        value={pGuide}
                        onChange={(e) => setPGuide(e.target.value)}
                        placeholder="1. ثبّت المتطلبات... 2. شغّل البوت..."
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="p-commands" className="block text-xs text-[#D4D4D8]">أوامر البوت</label>
                      <textarea
                        id="p-commands"
                        rows={4}
                        value={pCommandsGuide}
                        onChange={(e) => setPCommandsGuide(e.target.value)}
                        placeholder="!ping - فحص حالة البوت&#10;!menu - عرض القائمة"
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 font-mono text-xs text-[#F4F4F5]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="p-feat" className="block text-xs text-[#D4D4D8]">مميزات المشروع (ميزة في كل سطر)</label>
                    <textarea
                      id="p-feat"
                      rows={3}
                      value={pFeatures}
                      onChange={(e) => setPFeatures(e.target.value)}
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 border-t border-[#1E212B] pt-4">
                    <button
                      type="button"
                      onClick={() => handleSaveProject('save')}
                      className="rounded-lg border border-[#2B2F3C] bg-[#161922] px-5 py-2.5 text-sm font-medium text-[#F4F4F5] hover:border-[#D4AF37]"
                    >
                      حفظ المشروع
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveProject('activate')}
                      className="rounded-lg border border-emerald-700 bg-emerald-950/40 px-5 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-emerald-900/50"
                    >
                      تفعيل المشروع
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveProject('publish')}
                      className="rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D] hover:bg-[#E5C158]"
                    >
                      نشر المشروع
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. MOHAMED TERMINAL STANDALONE TAB */}
          {overview && tab === 'ide' && (
            <DevIdeWorkspace
              projects={overview.projects}
              selectedProjectId={ideProjectId}
              onSelectProject={setIdeProjectId}
              onProjectsChanged={loadOverview}
            />
          )}

          {/* 4. PROJECTS LIST TAB */}
          {overview && tab === 'projects' && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">جميع المشاريع ({overview.projects.length})</h2>
                <button
                  type="button"
                  onClick={openAddProjectWizard}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>+ إضافة مشروع</span>
                </button>
              </div>
              <div className="divide-y divide-[#1E212B]">
                {overview.projects.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5">
                    <div className="space-y-1">
                      <div className="font-semibold text-[#F4F4F5]">{p.title}</div>
                      <div className="text-xs text-[#9CA3AF]">
                        {p.bot_name} · {p.category} · {formatPriceLabel(p.is_paid, p.price, p.currency)} ·{' '}
                        <span className={p.status === 'published' ? 'text-emerald-400' : 'text-amber-300'}>
                          {p.status === 'published' ? 'منشور' : p.status === 'hidden' ? 'مخفي' : 'مسودة'}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setIdeProjectId(p.id);
                          setTab('ide');
                        }}
                        className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#D4AF37]"
                      >
                        MOHAMED TERMINAL
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditProject(p, 1)}
                        className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#F4F4F5]"
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleProjectStatus(p, p.status === 'published' ? 'hidden' : 'published')
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#D4D4D8]"
                      >
                        {p.status === 'published' ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        <span>{p.status === 'published' ? 'إخفاء' : 'نشر'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteProject(p.id)}
                        aria-label={`حذف ${p.title}`}
                        className="rounded-lg border border-[#2B2F3C] p-1.5 text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. POSTS & SERVICES MANAGEMENT TAB */}
          {overview && tab === 'posts-services' && (
            <div className="space-y-6">
              {/* Posts Manager */}
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-5">
                <div className="flex items-center justify-between border-b border-[#1E212B] pb-3">
                  <div className="flex items-center gap-2">
                    <Newspaper className="h-4 w-4 text-[#D4AF37]" />
                    <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                      {editingPostId ? 'تعديل البوست' : 'إدارة البوستات والمنشورات'}
                    </h2>
                  </div>
                  {editingPostId && (
                    <button type="button" onClick={resetPostForm} className="text-xs text-[#D4AF37]">
                      إلغاء التعديل
                    </button>
                  )}
                </div>

                <form onSubmit={handleSavePost} className="space-y-3 rounded-lg border border-[#22252E] bg-[#0D0F14] p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      value={postTitle}
                      onChange={(e) => setPostTitle(e.target.value)}
                      placeholder="عنوان البوست"
                      className="rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={postImage}
                        onChange={(e) => setPostImage(e.target.value)}
                        placeholder="رابط الصورة أو ارفع صورة"
                        className="flex-1 rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-xs text-[#F4F4F5]"
                      />
                      <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] bg-[#161922] px-3 py-2 text-xs text-[#D4AF37] whitespace-nowrap shrink-0">
                        <Upload className="h-3.5 w-3.5" />
                        <span>صورة</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          onChange={(e) => handleUploadMedia(e.target.files?.[0], 'post')}
                        />
                      </label>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    required
                    value={postDesc}
                    onChange={(e) => setPostDesc(e.target.value)}
                    placeholder="وصف وتفاصيل البوست..."
                    className="w-full rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-sm text-[#F4F4F5]"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={postPublished}
                        onChange={(e) => setPostPublished(e.target.checked)}
                        className="accent-[#D4AF37]"
                      />
                      <span>نشر البوست تلقائياً للمستخدمين</span>
                    </label>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#090A0D]"
                    >
                      {editingPostId ? 'حفظ تعديل البوست' : 'إضافة ونشر البوست'}
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-[#1E212B]">
                  {overview.posts.map((post) => (
                    <div key={post.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div className="space-y-1 max-w-xl">
                        <div className="font-bold text-sm text-[#F4F4F5]">{post.title}</div>
                        <p className="text-[#9CA3AF] line-clamp-2">{post.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPostId(post.id);
                            setPostTitle(post.title);
                            setPostDesc(post.description);
                            setPostImage(post.image_url);
                            setPostPublished(post.is_published);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#F4F4F5]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTogglePost(post)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#D4AF37]"
                        >
                          {post.is_published ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          <span>{post.is_published ? 'إخفاء' : 'إظهار'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePost(post.id)}
                          aria-label={`حذف البوست ${post.title}`}
                          className="rounded-lg border border-[#2B2F3C] p-1.5 text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Services Manager */}
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-5">
                <div className="flex items-center justify-between border-b border-[#1E212B] pb-3">
                  <div className="flex items-center gap-2">
                    <Briefcase className="h-4 w-4 text-[#D4AF37]" />
                    <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                      {editingServiceId ? 'تعديل الخدمة' : 'إدارة الخدمات'}
                    </h2>
                  </div>
                  {editingServiceId && (
                    <button type="button" onClick={resetServiceForm} className="text-xs text-[#D4AF37]">
                      إلغاء التعديل
                    </button>
                  )}
                </div>

                <form onSubmit={handleSaveService} className="space-y-3 rounded-lg border border-[#22252E] bg-[#0D0F14] p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      value={srvTitle}
                      onChange={(e) => setSrvTitle(e.target.value)}
                      placeholder="اسم الخدمة"
                      className="rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                    <input
                      type="text"
                      value={srvCategory}
                      onChange={(e) => setSrvCategory(e.target.value)}
                      placeholder="القسم (مثال: بوتات واتساب)"
                      className="rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                    <input
                      type="text"
                      value={srvPriceLabel}
                      onChange={(e) => setSrvPriceLabel(e.target.value)}
                      placeholder="السعر / الباقة (مثال: تبدأ من 500 ج.م)"
                      className="rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>
                  <textarea
                    rows={2}
                    required
                    value={srvDesc}
                    onChange={(e) => setSrvDesc(e.target.value)}
                    placeholder="وصف الخدمة ومميزاتها..."
                    className="w-full rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-sm text-[#F4F4F5]"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={srvVisible}
                        onChange={(e) => setSrvVisible(e.target.checked)}
                        className="accent-[#D4AF37]"
                      />
                      <span>إظهار الخدمة تلقائياً للمستخدمين</span>
                    </label>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#090A0D]"
                    >
                      {editingServiceId ? 'حفظ تعديل الخدمة' : 'إضافة خدمة جديدة'}
                    </button>
                  </div>
                </form>

                <div className="divide-y divide-[#1E212B]">
                  {overview.services.map((srv) => (
                    <div key={srv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div className="space-y-1 max-w-xl">
                        <div className="font-bold text-sm text-[#F4F4F5]">
                          {srv.title} <span className="text-xs font-normal text-[#D4AF37]">({srv.price_label})</span>
                        </div>
                        <p className="text-[#9CA3AF]">{srv.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingServiceId(srv.id);
                            setSrvTitle(srv.title);
                            setSrvCategory(srv.category);
                            setSrvPriceLabel(srv.price_label);
                            setSrvDesc(srv.description);
                            setSrvVisible(srv.is_visible);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#F4F4F5]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleService(srv)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 ${
                            srv.is_visible ? 'border-emerald-800 text-emerald-300' : 'border-[#2B2F3C] text-[#9CA3AF]'
                          }`}
                        >
                          {srv.is_visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          <span>{srv.is_visible ? 'إخفاء' : 'إظهار'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteService(srv.id)}
                          aria-label={`حذف الخدمة ${srv.title}`}
                          className="rounded-lg border border-[#2B2F3C] p-1.5 text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 6. SUPPORT TICKETS TAB */}
          {overview && tab === 'tickets' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-5 space-y-2">
                {overview.tickets.length === 0 ? (
                  <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 text-center text-xs text-[#9CA3AF]">
                    لا توجد تذاكر دعم فني حالياً.
                  </div>
                ) : (
                  overview.tickets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleOpenDevTicket(t.id)}
                      className={`w-full rounded-xl border p-4 text-right text-xs ${
                        activeTicket?.id === t.id
                          ? 'border-[#D4AF37] bg-[#161922]'
                          : 'border-[#22252E] bg-[#111318]'
                      }`}
                    >
                      <div className="flex justify-between gap-2 text-[#9CA3AF]">
                        <span className="truncate">{t.user_name} ({t.user_email})</span>
                        <span className="text-[#D4AF37] font-semibold whitespace-nowrap shrink-0">
                          {getTicketStatusLabel(t.status)}
                        </span>
                      </div>
                      <div className="mt-1 font-bold text-sm text-[#F4F4F5]">{t.subject}</div>
                    </button>
                  ))
                )}
              </div>
              <div className="lg:col-span-7">
                {activeTicket ? (
                  <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E212B] pb-3">
                      <div>
                        <h3 className="font-display text-lg font-bold text-[#F4F4F5]">{activeTicket.subject}</h3>
                        <div className="text-xs text-[#9CA3AF]">
                          صاحب التذكرة: {activeTicket.user_name} · {activeTicket.user_email}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={activeTicket.status}
                          onChange={(e) => handleChangeTicketStatus(activeTicket.id, e.target.value)}
                          aria-label="حالة التذكرة"
                          className="rounded-lg border border-[#262934] bg-[#0D0F14] px-2.5 py-1.5 text-xs text-[#D4AF37]"
                        >
                          <option value="new">جديدة</option>
                          <option value="in_review">قيد المراجعة</option>
                          <option value="replied">تم الرد</option>
                          <option value="closed">مغلقة</option>
                        </select>
                        {activeTicket.status !== 'closed' && (
                          <button
                            type="button"
                            onClick={() => handleChangeTicketStatus(activeTicket.id, 'closed')}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-800 px-3 py-1.5 text-xs text-red-300 hover:bg-red-950/30"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>إغلاق التذكرة</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#22252E] bg-[#0D0F14] p-3 text-sm text-[#E5E7EB] space-y-2">
                      <p className="whitespace-pre-line">{activeTicket.message}</p>
                      {activeTicket.attachment_path && (
                        <img src={activeTicket.attachment_path} alt="مرفق التذكرة" className="max-h-56 rounded" />
                      )}
                    </div>

                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {ticketReplies.map((r) => (
                        <div key={r.id} className="rounded-lg border border-[#22252E] bg-[#0D0F14] p-3 text-xs space-y-1">
                          <div className="font-bold text-[#D4AF37]">{r.sender_name}</div>
                          <p className="text-[#E5E7EB]">{r.message}</p>
                        </div>
                      ))}
                    </div>

                    <form onSubmit={handleReplyDevTicket} className="space-y-3 border-t border-[#1E212B] pt-3">
                      <textarea
                        rows={3}
                        required
                        value={ticketReplyText}
                        onChange={(e) => setTicketReplyText(e.target.value)}
                        placeholder="اكتب رد المطور (سيصل إشعار للمستخدم)..."
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] p-3 text-sm text-[#F4F4F5]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <select
                          value={ticketReplyStatus}
                          onChange={(e) => setTicketReplyStatus(e.target.value)}
                          className="rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-1.5 text-xs text-[#D4D4D8]"
                        >
                          <option value="replied">تحديث الحالة: تم الرد</option>
                          <option value="in_review">تحديث الحالة: قيد المراجعة</option>
                          <option value="closed">تحديث الحالة: إغلاق التذكرة</option>
                        </select>
                        <button type="submit" className="rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#090A0D]">
                          إرسال الرد وإشعار المستخدم
                        </button>
                      </div>
                    </form>
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#22252E] bg-[#111318] p-8 text-center text-sm text-[#9CA3AF]">
                    اختر تذكرة لعرض تفاصيلها ومرفقاتها والرد عليها.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7. WHATSAPP BOTS MANAGEMENT TAB */}
          {overview && tab === 'whatsapp' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                    إدارة بوتات وجلسات واتساب ({overview.whatsappSessions.length})
                  </h2>
                </div>
                {overview.whatsappSessions.length === 0 ? (
                  <p className="text-sm text-[#9CA3AF]">لا توجد جلسات ربط مسجلة حالياً.</p>
                ) : (
                  <div className="divide-y divide-[#1E212B]">
                    {overview.whatsappSessions.map((ws) => (
                      <div key={ws.id} className="flex flex-wrap items-center justify-between gap-4 py-4 text-xs">
                        <div className="space-y-1">
                          <div className="font-bold text-sm text-[#F4F4F5]">
                            {ws.project_title} ({ws.bot_name})
                          </div>
                          <div className="text-[#9CA3AF]">
                            المستخدم: {ws.user_name} · الطريقة: {ws.link_method === 'qr' ? 'QR Code' : 'Pairing Code'} · الرقم:{' '}
                            <span dir="ltr" className="font-mono">{ws.phone_number || 'QR'}</span>
                          </div>
                          <div className="text-[#6B7280] tabular-nums">
                            آخر اتصال: {ws.last_connected_at || 'لم يتصل بعد'} · الحالة:{' '}
                            <span className="text-[#D4AF37] font-semibold">{getBotStatusLabel(ws.status).label}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleDevWaAction(ws.id, 'start')}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-white hover:bg-emerald-600"
                          >
                            <Play className="h-3 w-3" />
                            <span>تشغيل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDevWaAction(ws.id, 'stop')}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#D4D4D8]"
                          >
                            <Square className="h-3 w-3" />
                            <span>إيقاف</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDevWaAction(ws.id, 'reconnect')}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#D4AF37]"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>إعادة اتصال</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setWaCmdSession(ws);
                              setWaCmdList(ws.commands || []);
                            }}
                            className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#F4F4F5]"
                          >
                            الأوامر
                          </button>
                          <button
                            type="button"
                            onClick={() => setWaLogsSession(ws)}
                            className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#9CA3AF]"
                          >
                            السجلات
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteDevWaSession(ws.id)}
                            aria-label={`حذف جلسة ${ws.bot_name}`}
                            className="rounded-lg border border-[#2B2F3C] p-1.5 text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {waCmdSession && (
                <div className="rounded-xl border border-[#D4AF37]/50 bg-[#111318] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-[#D4AF37]">
                      تعديل أوامر البوت: {waCmdSession.bot_name}
                    </h3>
                    <button type="button" onClick={() => setWaCmdSession(null)} className="text-xs text-[#9CA3AF]">
                      إغلاق
                    </button>
                  </div>
                  <div className="space-y-2">
                    {waCmdList.map((cmd, idx) => (
                      <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                        <input
                          type="text"
                          dir="ltr"
                          value={cmd.trigger}
                          onChange={(e) => {
                            const next = [...waCmdList];
                            next[idx] = { ...cmd, trigger: e.target.value };
                            setWaCmdList(next);
                          }}
                          className="sm:col-span-3 rounded border border-[#262934] bg-[#0D0F14] px-2.5 py-1.5 font-mono text-xs text-[#F4F4F5]"
                        />
                        <input
                          type="text"
                          value={cmd.response}
                          onChange={(e) => {
                            const next = [...waCmdList];
                            next[idx] = { ...cmd, response: e.target.value };
                            setWaCmdList(next);
                          }}
                          className="sm:col-span-7 rounded border border-[#262934] bg-[#0D0F14] px-2.5 py-1.5 text-xs text-[#F4F4F5]"
                        />
                        <button
                          type="button"
                          onClick={() => setWaCmdList(waCmdList.filter((_, i) => i !== idx))}
                          className="sm:col-span-2 text-xs text-red-400 hover:underline"
                        >
                          حذف
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setWaCmdList([...waCmdList, { trigger: '!info', response: 'رد تلقائي', enabled: true }])}
                      className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-xs text-[#D4AF37]"
                    >
                      + إضافة أمر
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDevWaCommands}
                      className="rounded-lg bg-[#D4AF37] px-4 py-1.5 text-xs font-bold text-[#090A0D]"
                    >
                      حفظ الأوامر
                    </button>
                  </div>
                </div>
              )}

              {waLogsSession && (
                <div className="rounded-xl border border-[#22252E] bg-[#090A0D] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-[#F4F4F5]">
                      سجلات التشغيل والأخطاء: {waLogsSession.bot_name}
                    </h3>
                    <button type="button" onClick={() => setWaLogsSession(null)} className="text-xs text-[#9CA3AF]">
                      إغلاق
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-1 font-mono text-xs">
                    {(waLogsSession.error_logs || []).length === 0 ? (
                      <p className="text-[#9CA3AF]">لا توجد سجلات مسجلة.</p>
                    ) : (
                      waLogsSession.error_logs.map((entry, idx) => (
                        <div key={idx} className={entry.level === 'error' ? 'text-red-400' : 'text-[#D1D5DB]'}>
                          [{(entry.time || '').slice(11, 19) || '--:--:--'}] ({entry.level || 'info'}) {entry.message}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 8. PAYMENTS & VODAFONE CASH TAB */}
          {overview && tab === 'payments' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">طلبات الدفع وإثباتات التحويل</h2>
                {overview.payments.length === 0 ? (
                  <p className="text-sm text-[#9CA3AF]">لا توجد طلبات دفع حتى الآن.</p>
                ) : (
                  <div className="space-y-4">
                    {overview.payments.map((pay) => (
                      <div key={pay.id} className="rounded-lg border border-[#22252E] bg-[#0D0F14] p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="space-y-1 text-xs">
                            <div className="text-sm font-bold text-[#F4F4F5]">{pay.project_title}</div>
                            <div className="text-[#A1A1AA]">
                              المستخدم: {pay.user_name} ({pay.user_email})
                            </div>
                            <div className="text-[#D4AF37] font-mono tabular-nums">
                              {formatPriceLabel(true, pay.amount, pay.currency)} · {pay.payment_method_name} · {pay.created_at.slice(0, 16)}
                            </div>
                            {pay.transaction_note && (
                              <div className="text-[#9CA3AF]">ملاحظة: {pay.transaction_note}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewProofUrl(pay.proof_image_path)}
                              className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-xs text-[#D4AF37]"
                            >
                              عرض الإيصال
                            </button>
                            <span
                              className={`text-xs font-bold ${
                                pay.status === 'approved'
                                  ? 'text-emerald-400'
                                  : pay.status === 'rejected'
                                    ? 'text-red-400'
                                    : 'text-amber-300'
                              }`}
                            >
                              {pay.status === 'approved' ? 'مقبول' : pay.status === 'rejected' ? 'مرفوض' : 'بانتظار المراجعة'}
                            </span>
                          </div>
                        </div>

                        {pay.status === 'pending' && (
                          <div className="flex flex-wrap items-center gap-2 border-t border-[#1A1D26] pt-3">
                            <input
                              type="text"
                              value={rejectNoteMap[pay.id] || ''}
                              onChange={(e) => setRejectNoteMap({ ...rejectNoteMap, [pay.id]: e.target.value })}
                              placeholder="ملاحظة أو سبب الرفض (اختياري)"
                              className="flex-1 min-w-[200px] rounded-lg border border-[#262934] bg-[#111318] px-3 py-1.5 text-xs text-[#F4F4F5]"
                            />
                            <button
                              type="button"
                              onClick={() => handleReviewPayment(pay.id, 'approved')}
                              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                            >
                              قبول وتفعيل المشروع
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReviewPayment(pay.id, 'rejected')}
                              className="rounded-lg border border-red-800 px-4 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-950/40"
                            >
                              رفض الطلب
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {previewProofUrl && (
                <div className="rounded-xl border border-[#D4AF37]/50 bg-[#111318] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#D4AF37]">معاينة صورة إثبات الدفع</span>
                    <button
                      type="button"
                      onClick={() => setPreviewProofUrl('')}
                      className="text-xs text-[#9CA3AF] hover:text-[#F4F4F5]"
                    >
                      إغلاق
                    </button>
                  </div>
                  <img src={previewProofUrl} alt="إثبات التحويل" className="max-h-96 rounded-lg border border-[#262934]" />
                </div>
              )}

              {/* Payment Methods Manager (Vodafone Cash Editable) */}
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">وسائل الدفع وفودافون كاش</h2>
                <div className="divide-y divide-[#1E212B]">
                  {overview.paymentMethods.map((pm) => (
                    <div key={pm.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div className="max-w-lg space-y-1">
                        <div className="font-bold text-[#F4F4F5]">
                          {pm.name} · <span className="font-mono text-[#D4AF37]" dir="ltr">{pm.account_number}</span>
                        </div>
                        <div className="text-[#9CA3AF]">{pm.instructions}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPm({ ...pm })}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-[#F4F4F5]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTogglePaymentMethod(pm.id, pm.is_active)}
                          className={`rounded-lg border px-3 py-1.5 ${
                            pm.is_active ? 'border-emerald-800 text-emerald-300' : 'border-[#2B2F3C] text-[#9CA3AF]'
                          }`}
                        >
                          {pm.is_active ? 'مفعلة' : 'معطلة'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePaymentMethod(pm.id)}
                          aria-label={`حذف ${pm.name}`}
                          className="rounded-lg border border-[#2B2F3C] p-1.5 text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {editingPm && (
                  <form onSubmit={handleSaveEditedPaymentMethod} className="rounded-lg border border-[#D4AF37]/50 bg-[#0D0F14] p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs font-bold text-[#D4AF37]">
                      <span>تعديل وسيلة الدفع: {editingPm.name}</span>
                      <button type="button" onClick={() => setEditingPm(null)} className="text-[#9CA3AF]">
                        إلغاء
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={editingPm.name}
                        onChange={(e) => setEditingPm({ ...editingPm, name: e.target.value })}
                        className="rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-xs text-[#F4F4F5]"
                      />
                      <input
                        type="text"
                        required
                        dir="ltr"
                        value={editingPm.account_number}
                        onChange={(e) => setEditingPm({ ...editingPm, account_number: e.target.value })}
                        className="rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 font-mono text-xs text-[#F4F4F5]"
                      />
                    </div>
                    <input
                      type="text"
                      value={editingPm.instructions}
                      onChange={(e) => setEditingPm({ ...editingPm, instructions: e.target.value })}
                      className="w-full rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 text-xs text-[#F4F4F5]"
                    />
                    <button type="submit" className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D]">
                      حفظ التعديل
                    </button>
                  </form>
                )}

                <form onSubmit={handleAddPaymentMethod} className="grid grid-cols-1 gap-3 border-t border-[#1E212B] pt-4 sm:grid-cols-3">
                  <input
                    type="text"
                    required
                    value={pmName}
                    onChange={(e) => setPmName(e.target.value)}
                    placeholder="اسم الوسيلة (مثال: InstaPay)"
                    className="rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                  />
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={pmAccount}
                    onChange={(e) => setPmAccount(e.target.value)}
                    placeholder="رقم الحساب أو العنوان"
                    className="rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                  />
                  <input
                    type="text"
                    value={pmInstructions}
                    onChange={(e) => setPmInstructions(e.target.value)}
                    placeholder="تعليمات التحويل للمستخدم"
                    className="rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                  />
                  <button type="submit" className="sm:col-span-3 w-fit rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D]">
                    إضافة وسيلة دفع جديدة
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* 9. USERS & NOTIFICATIONS TAB */}
          {overview && tab === 'users' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">إدارة المستخدمين ({overview.users.length})</h2>
                {overview.users.length === 0 ? (
                  <p className="text-xs text-[#9CA3AF]">لا يوجد مستخدمون مسجلون حالياً.</p>
                ) : (
                  <div className="divide-y divide-[#1E212B]">
                    {overview.users.map((u) => (
                      <div
                        key={u.id}
                        data-testid={`user-row-${u.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[#F4F4F5]">{u.name}</span>
                            {!u.is_active && (
                              <span className="rounded bg-red-950/60 border border-red-800/60 px-2 py-0.5 text-[10px] text-red-300">
                                محظور
                              </span>
                            )}
                          </div>
                          <div className="text-[#9CA3AF]" dir="ltr">{u.email}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleUser(u.id, { email_verified: u.email_verified ? 0 : 1 })}
                            className={`rounded-lg border px-3 py-1.5 ${
                              u.email_verified ? 'border-emerald-800 text-emerald-300' : 'border-amber-800 text-amber-300'
                            }`}
                          >
                            {u.email_verified ? 'البريد مؤكد' : 'تفعيل البريد'}
                          </button>
                          <button
                            type="button"
                            data-testid={`ban-user-${u.id}`}
                            onClick={() => handleToggleUser(u.id, { is_active: u.is_active ? 0 : 1 })}
                            className={`inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 ${
                              u.is_active
                                ? 'border-amber-800/70 text-amber-300 hover:bg-amber-950/30'
                                : 'border-emerald-800 text-emerald-300 hover:bg-emerald-950/30'
                            }`}
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span>{u.is_active ? 'حظر' : 'فك الحظر'}</span>
                          </button>
                          {confirmDeleteUserId === u.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`confirm-delete-user-${u.id}`}
                                onClick={() => handleDeleteUser(u.id)}
                                className="rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white"
                              >
                                تأكيد الحذف
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(null)}
                                className="rounded-lg border border-[#2B2F3C] px-2.5 py-1.5 text-[#9CA3AF]"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-testid={`delete-user-${u.id}`}
                              onClick={() => setConfirmDeleteUserId(u.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-900/60 px-3 py-1.5 text-red-300 hover:bg-red-950/30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>حذف</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form onSubmit={handleSendNotification} className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-3">
                <div className="flex items-center gap-2 font-display text-lg font-bold text-[#F4F4F5]">
                  <Bell className="h-4 w-4 text-[#D4AF37]" />
                  <span>إرسال إشعار داخل المنصة</span>
                </div>
                <select
                  value={notifTarget}
                  onChange={(e) => setNotifTarget(e.target.value)}
                  className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                >
                  <option value="all">جميع المستخدمين النشطين</option>
                  {overview.users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={notifTitle}
                  onChange={(e) => setNotifTitle(e.target.value)}
                  placeholder="عنوان الإشعار"
                  className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                />
                <textarea
                  rows={2}
                  required
                  value={notifBody}
                  onChange={(e) => setNotifBody(e.target.value)}
                  placeholder="محتوى الإشعار..."
                  className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                />
                <button type="submit" className="rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#090A0D]">
                  إرسال الإشعار
                </button>
              </form>
            </div>
          )}

          {/* 9B. AUDIT LOGS TAB */}
          {overview && tab === 'logs' && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-[#D4AF37]" />
                  <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                    سجل العمليات الأمني والإداري ({overview.auditLogs.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={loadOverview}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-xs text-[#D4D4D8] hover:border-[#D4AF37]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>تحديث السجل</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="border-b border-[#1E212B] text-[#9CA3AF]">
                    <tr>
                      <th className="px-3 py-2.5">التاريخ والوقت</th>
                      <th className="px-3 py-2.5">المنفذ</th>
                      <th className="px-3 py-2.5">الصلاحية</th>
                      <th className="px-3 py-2.5">العملية</th>
                      <th className="px-3 py-2.5">الهدف</th>
                      <th className="px-3 py-2.5">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1A1D26]">
                    {overview.auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-3 py-2 font-mono text-[#6B7280] tabular-nums whitespace-nowrap">
                          {log.created_at}
                        </td>
                        <td className="px-3 py-2 text-[#F4F4F5]" dir="ltr">{log.actor_email}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#9CA3AF]">
                          {log.actor_role || 'user'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#D4AF37] whitespace-nowrap">{log.action}</td>
                        <td className="px-3 py-2 text-[#D4D4D8] whitespace-nowrap">
                          {log.target_type ? `${log.target_type}${log.target_id ? ` #${log.target_id}` : ''}` : '-'}
                        </td>
                        <td className="px-3 py-2 text-[#A1A1AA]">{log.details || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 10. SETTINGS & 2FA TAB (Super Admin only) */}
          {overview && tab === 'settings' && isSuperAdmin && (
            <div className="space-y-6">
              {/* Secret Route Notice */}
              <div className="rounded-xl border border-[#D4AF37]/30 bg-[#111318] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 font-display text-base font-bold text-[#F4F4F5]">
                    <ShieldCheck className="h-4 w-4 text-[#D4AF37]" />
                    <span>المسار السري للوحة التحكم</span>
                  </div>
                  <p className="text-xs text-[#9CA3AF]">
                    هذا المسار <span dir="ltr" className="font-mono text-[#D4AF37]">/dev-portal</span> مخفي تماماً عن واجهة الموقع العامة ولا يظهر في أي قائمة أو رابط.
                  </p>
                </div>
              </div>

              {/* Two-Factor Authentication (2FA) */}
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-[#D4AF37]" />
                    <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                      التحقق بخطوتين (2FA) للوحة المطور
                    </h2>
                  </div>
                  <span className={`text-xs font-bold ${overview.twoFactorEnabled ? 'text-emerald-400' : 'text-[#9CA3AF]'}`}>
                    {overview.twoFactorEnabled ? 'مفعّل ومحمى' : 'غير مفعّل'}
                  </span>
                </div>

                {!overview.twoFactorEnabled ? (
                  tfaSetupData ? (
                    <form onSubmit={handleEnable2fa} className="space-y-4 rounded-lg border border-[#262934] bg-[#0D0F14] p-4">
                      <div className="flex flex-col sm:flex-row items-center gap-5">
                        <img
                          src={tfaSetupData.qrDataUrl}
                          alt="رمز QR للمصادقة الثنائية"
                          className="h-40 w-40 rounded-lg border border-[#262934] bg-white p-1"
                        />
                        <div className="space-y-2 text-xs text-[#D4D4D8]">
                          <p>1. امسح رمز QR عبر تطبيق Google Authenticator أو Authy.</p>
                          <p>2. أو أدخل المفتاح السري يدوياً:</p>
                          <div className="rounded bg-[#111318] border border-[#262934] px-3 py-2 font-mono text-[#D4AF37] select-all" dir="ltr">
                            {tfaSetupData.secret}
                          </div>
                          <p>3. أدخل الرمز المكون من 6 أرقام الظاهر في التطبيق لتفعيل الحماية:</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          required
                          inputMode="numeric"
                          maxLength={6}
                          dir="ltr"
                          value={tfaConfirmCode}
                          onChange={(e) => setTfaConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="000000"
                          className="w-40 rounded-lg border border-[#262934] bg-[#111318] px-3 py-2 font-mono text-center text-sm tracking-widest text-[#F4F4F5]"
                        />
                        <button type="submit" className="rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#090A0D]">
                          تأكيد وتفعيل 2FA
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-[#9CA3AF]">
                        أضف طبقة حماية ثانية عبر تطبيق المصادقة لمنع دخول أي شخص حتى لو عرف كلمة المرور.
                      </p>
                      <button
                        type="button"
                        onClick={handleStart2faSetup}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>إعداد التحقق الثنائي (2FA)</span>
                      </button>
                    </div>
                  )
                ) : (
                  <form onSubmit={handleDisable2fa} className="flex flex-wrap items-center gap-3">
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      maxLength={6}
                      dir="ltr"
                      value={tfaDisableCode}
                      onChange={(e) => setTfaDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="أدخل كود 2FA لتعطيله"
                      className="w-48 rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 font-mono text-center text-xs text-[#F4F4F5]"
                    />
                    <button
                      type="submit"
                      className="rounded-lg border border-red-800 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-950/30"
                    >
                      تعطيل التحقق الثنائي
                    </button>
                  </form>
                )}
              </div>

              <form onSubmit={handleSaveSettings} className="space-y-6">
                <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
                  <h2 className="font-display text-lg font-bold text-[#F4F4F5]">إعدادات الموقع والمطور</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-xs text-[#D4D4D8]">اسم المنصة</label>
                      <input
                        type="text"
                        value={siteName}
                        onChange={(e) => setSiteName(e.target.value)}
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#D4D4D8]">العنوان الفرعي للمنصة</label>
                      <input
                        type="text"
                        value={siteTagline}
                        onChange={(e) => setSiteTagline(e.target.value)}
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#D4D4D8]">اسم المطور</label>
                      <input
                        type="text"
                        value={devName}
                        onChange={(e) => setDevName(e.target.value)}
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#D4D4D8]">المسمى الوظيفي</label>
                      <input
                        type="text"
                        value={devTitle}
                        onChange={(e) => setDevTitle(e.target.value)}
                        className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#D4D4D8]">نبذة المطور</label>
                    <textarea
                      rows={3}
                      value={devBio}
                      onChange={(e) => setDevBio(e.target.value)}
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#D4D4D8]">ساعات الدعم الفني</label>
                    <input
                      type="text"
                      value={supportHours}
                      onChange={(e) => setSupportHours(e.target.value)}
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 text-[#D4AF37]" />
                      <h2 className="font-display text-lg font-bold text-[#F4F4F5]">إعدادات البريد الإلكتروني (EmailJS)</h2>
                    </div>
                    <span className="text-xs font-semibold text-emerald-400">
                      مفعّل ({overview.emailStatus.serviceId} / {overview.emailStatus.templateId})
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="email-sender-name" className="text-xs text-[#D4D4D8]">اسم المرسل داخل القالب</label>
                    <input
                      id="email-sender-name"
                      type="text"
                      value={emailSenderName}
                      onChange={(e) => setEmailSenderName(e.target.value)}
                      placeholder="MOHAMMED EL ARABY"
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 border-t border-[#1E212B] pt-4">
                    <button type="submit" className="rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D]">
                      حفظ الإعدادات
                    </button>
                    <div className="flex items-center gap-2">
                      <input
                        type="email"
                        dir="ltr"
                        value={testEmailTo}
                        onChange={(e) => setTestEmailTo(e.target.value)}
                        placeholder="test@example.com"
                        className="rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-xs text-[#F4F4F5]"
                      />
                      <button
                        type="button"
                        onClick={handleTestEmail}
                        className="rounded-lg border border-[#2B2F3C] px-4 py-2 text-xs font-semibold text-[#D4AF37] hover:border-[#D4AF37]"
                      >
                        إرسال رسالة اختبار
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
