import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCircle2,
  CreditCard,
  Download,
  FolderKanban,
  LogOut,
  Settings,
  Smartphone,
  Ticket,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import type {
  NotificationItem,
  PaymentRecord,
  Project,
  SupportTicket,
  User,
  UserSessionItem,
  WhatsAppSession,
} from '../types';
import { formatPriceLabel } from '../utils/validation';
import type { AppRoute } from './Navbar';

interface UserDashboardPageProps {
  user: User | null;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
  onNavigate: (route: AppRoute, param?: string) => void;
  onRefreshBootstrap: () => void;
}

type DashTab = 'projects' | 'payments' | 'tickets' | 'notifications' | 'settings';

export function UserDashboardPage({
  user,
  onUserUpdated,
  onLogout,
  onNavigate,
  onRefreshBootstrap,
}: UserDashboardPageProps) {
  const [tab, setTab] = useState<DashTab>('projects');
  const [loading, setLoading] = useState(true);
  const [myProjects, setMyProjects] = useState<Project[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [sessions, setSessions] = useState<UserSessionItem[]>([]);
  const [whatsappSessions, setWhatsappSessions] = useState<WhatsAppSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<number>(0);

  // Settings form
  const [editName, setEditName] = useState(user?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        user: User;
        currentSessionId: number;
        myProjects: Project[];
        payments: PaymentRecord[];
        tickets: SupportTicket[];
        notifications: NotificationItem[];
        sessions: UserSessionItem[];
        whatsappSessions: WhatsAppSession[];
      }>('/api/user/dashboard');
      setMyProjects(res.myProjects);
      setPayments(res.payments);
      setTickets(res.tickets);
      setNotifications(res.notifications);
      setSessions(res.sessions);
      setWhatsappSessions(res.whatsappSessions);
      setCurrentSessionId(res.currentSessionId);
      setEditName(res.user.name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'تعذر تحميل لوحة الحساب');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) {
      loadDashboard();
    }
  }, [user?.id]);

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">حساب المستخدم</h1>
        <p className="text-sm text-[#9CA3AF]">يرجى تسجيل الدخول للوصول إلى مشاريعك وسجل المدفوعات والتذاكر.</p>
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

  const handleMarkAllRead = async () => {
    await apiFetch('/api/user/notifications/read', { method: 'POST', body: JSON.stringify({}) });
    await loadDashboard();
    onRefreshBootstrap();
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ user: User }>('/api/user/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: editName }),
      });
      onUserUpdated(res.user);
      setMsg('تم تحديث بيانات الحساب');
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر الحفظ');
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await apiFetch<{ message: string }>('/api/user/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (eObj) {
      setErr(eObj instanceof Error ? eObj.message : 'تعذر تغيير كلمة المرور');
    }
  };

  const handleRevokeSession = async (id: number) => {
    await apiFetch(`/api/user/sessions/${id}`, { method: 'DELETE' });
    if (id === currentSessionId) {
      onLogout();
    } else {
      await loadDashboard();
    }
  };

  const freeSaved = myProjects.filter((p) => !p.is_paid);
  const paidOwned = myProjects.filter((p) => p.is_paid);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      {/* Header Card */}
      <div className="flex flex-col gap-6 rounded-xl border border-[#22252E] bg-[#111318] p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
            <span>{user.email}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{user.email_verified ? 'البريد مؤكد' : 'غير مؤكد'}</span>
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">{user.name}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('whatsapp')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D] hover:bg-[#E5C158]"
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span>إدارة جلسات واتساب ({whatsappSessions.length})</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2B2F3C] px-4 py-2 text-xs font-medium text-[#D4D4D8] hover:border-red-500/60 hover:text-red-300"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#1E212B] pb-3">
        {[
          { key: 'projects', label: `مشاريعي (${myProjects.length})`, icon: FolderKanban },
          { key: 'payments', label: `سجل المدفوعات (${payments.length})`, icon: CreditCard },
          { key: 'tickets', label: `تذاكر الدعم (${tickets.length})`, icon: Ticket },
          {
            key: 'notifications',
            label: `الإشعارات (${notifications.filter((n) => !n.is_read).length})`,
            icon: Bell,
          },
          { key: 'settings', label: 'إعدادات الحساب', icon: Settings },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as DashTab)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#D4AF37] text-[#090A0D] font-bold'
                  : 'border border-[#22252E] bg-[#111318] text-[#A1A1AA] hover:text-[#F4F4F5]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-[#22252E] bg-[#111318]" />
      ) : (
        <>
          {tab === 'projects' && (
            <div className="space-y-8">
              {/* Paid owned projects */}
              <div className="space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                  المشاريع المدفوعة التي حصلت عليها ({paidOwned.length})
                </h2>
                {paidOwned.length === 0 ? (
                  <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 text-sm text-[#9CA3AF]">
                    لا توجد مشاريع مدفوعة مفعلة في حسابك بعد.{' '}
                    <button type="button" onClick={() => onNavigate('paid')} className="text-[#D4AF37] underline">
                      تصفح المشاريع المدفوعة
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {paidOwned.map((p) => (
                      <div key={p.id} className="rounded-xl border border-[#22252E] bg-[#111318] p-5 flex items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="font-display font-bold text-[#F4F4F5]">{p.title}</div>
                          <div className="text-xs text-[#9CA3AF]">{p.bot_name} · {p.category}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={`/api/projects/${p.id}/download`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-3 py-2 text-xs font-bold text-[#090A0D]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>تنزيل</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => onNavigate('whatsapp', String(p.id))}
                            className="rounded-lg border border-[#2B2F3C] px-3 py-2 text-xs text-[#F4F4F5] hover:border-[#D4AF37]"
                          >
                            ربط
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Free projects */}
              <div className="space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">
                  المشاريع المجانية المضافة لحسابك ({freeSaved.length})
                </h2>
                {freeSaved.length === 0 ? (
                  <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 text-sm text-[#9CA3AF]">
                    لم تضف مشاريع مجانية لحسابك بعد.{' '}
                    <button type="button" onClick={() => onNavigate('free')} className="text-[#D4AF37] underline">
                      استعرض المشاريع المجانية
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {freeSaved.map((p) => (
                      <div key={p.id} className="rounded-xl border border-[#22252E] bg-[#111318] p-5 flex items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="font-display font-bold text-[#F4F4F5]">{p.title}</div>
                          <div className="text-xs text-[#9CA3AF]">{p.bot_name} · مجاني</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={`/api/projects/${p.id}/download`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4AF37] px-3 py-2 text-xs font-bold text-[#090A0D]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>تنزيل</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => onNavigate('whatsapp', String(p.id))}
                            className="rounded-lg border border-[#2B2F3C] px-3 py-2 text-xs text-[#F4F4F5] hover:border-[#D4AF37]"
                          >
                            ربط
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'payments' && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] overflow-hidden">
              {payments.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#9CA3AF]">لا توجد طلبات دفع مسجلة حتى الآن.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-sm">
                    <thead className="border-b border-[#1E212B] bg-[#0D0F14] text-xs text-[#9CA3AF]">
                      <tr>
                        <th className="px-4 py-3 font-medium">المشروع</th>
                        <th className="px-4 py-3 font-medium">وسيلة الدفع</th>
                        <th className="px-4 py-3 font-medium">المبلغ</th>
                        <th className="px-4 py-3 font-medium">الحالة</th>
                        <th className="px-4 py-3 font-medium">التاريخ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1B1E27]">
                      {payments.map((pay) => (
                        <tr key={pay.id} className="hover:bg-[#151821]">
                          <td className="px-4 py-3 font-medium text-[#F4F4F5]">{pay.project_title}</td>
                          <td className="px-4 py-3 text-[#A1A1AA]">{pay.payment_method_name}</td>
                          <td className="px-4 py-3 font-mono text-[#D4AF37] tabular-nums">
                            {formatPriceLabel(true, pay.amount, pay.currency)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={
                                pay.status === 'approved'
                                  ? 'text-emerald-400'
                                  : pay.status === 'rejected'
                                    ? 'text-red-400'
                                    : 'text-amber-300'
                              }
                            >
                              {pay.status === 'approved'
                                ? 'مقبول'
                                : pay.status === 'rejected'
                                  ? `مرفوض${pay.admin_note ? ` (${pay.admin_note})` : ''}`
                                  : 'قيد المراجعة'}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-[#9CA3AF] tabular-nums">
                            {pay.created_at.slice(0, 16)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'tickets' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">طلبات الدعم الفني</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('support')}
                  className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-bold text-[#090A0D]"
                >
                  فتح تذكرة جديدة / عرض التذاكر
                </button>
              </div>
              {tickets.length === 0 ? (
                <div className="rounded-xl border border-[#22252E] bg-[#111318] p-8 text-center text-sm text-[#9CA3AF]">
                  لا توجد تذاكر دعم فني حتى الآن.
                </div>
              ) : (
                <div className="space-y-3">
                  {tickets.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-xl border border-[#22252E] bg-[#111318] p-4"
                    >
                      <div className="space-y-1">
                        <div className="font-semibold text-[#F4F4F5]">{t.subject}</div>
                        <div className="text-xs text-[#9CA3AF]">
                          {t.category} · {t.updated_at.slice(0, 16)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('support', String(t.id))}
                        className="rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-xs text-[#D4AF37] hover:border-[#D4AF37]"
                      >
                        فتح التذكرة
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'notifications' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">الإشعارات</h2>
                {notifications.some((n) => !n.is_read) && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="text-xs text-[#D4AF37] hover:underline"
                  >
                    تحديد الكل كمقروء
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <div className="rounded-xl border border-[#22252E] bg-[#111318] p-8 text-center text-sm text-[#9CA3AF]">
                  لا توجد إشعارات حالياً.
                </div>
              ) : (
                <div className="divide-y divide-[#1E212B] rounded-xl border border-[#22252E] bg-[#111318]">
                  {notifications.map((n) => (
                    <div key={n.id} className="p-4 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F4F5]">
                          <span>{n.title}</span>
                          {!n.is_read && <span className="text-xs text-[#D4AF37]">(جديد)</span>}
                        </div>
                        <p className="text-xs text-[#A1A1AA]">{n.body}</p>
                      </div>
                      <span className="font-mono text-xs text-[#6B7280] tabular-nums shrink-0">
                        {n.created_at.slice(0, 16)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {msg && (
                <div className="lg:col-span-2 rounded-lg border border-emerald-900/60 bg-emerald-950/30 p-3 text-xs text-emerald-300">
                  {msg}
                </div>
              )}
              {err && (
                <div className="lg:col-span-2 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                  {err}
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">بيانات الحساب</h2>
                <div className="space-y-1.5">
                  <label htmlFor="prof-name" className="block text-xs text-[#D4D4D8]">الاسم</label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs text-[#D4D4D8]">البريد الإلكتروني</label>
                  <input
                    type="email"
                    disabled
                    dir="ltr"
                    value={user.email}
                    className="w-full rounded-lg border border-[#1E212B] bg-[#0A0B0F] px-3 py-2 text-sm text-[#6B7280]"
                  />
                </div>
                <button type="submit" className="rounded-lg bg-[#D4AF37] px-5 py-2.5 text-xs font-bold text-[#090A0D]">
                  حفظ التغييرات
                </button>
              </form>

              <form onSubmit={handleChangePassword} className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">تغيير كلمة المرور</h2>
                <div className="space-y-1.5">
                  <label htmlFor="cur-pass" className="block text-xs text-[#D4D4D8]">كلمة المرور الحالية</label>
                  <input
                    id="cur-pass"
                    type="password"
                    required
                    dir="ltr"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="new-pass" className="block text-xs text-[#D4D4D8]">كلمة المرور الجديدة</label>
                  <input
                    id="new-pass"
                    type="password"
                    required
                    dir="ltr"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="conf-pass" className="block text-xs text-[#D4D4D8]">تأكيد كلمة المرور الجديدة</label>
                  <input
                    id="conf-pass"
                    type="password"
                    required
                    dir="ltr"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5]"
                  />
                </div>
                <button type="submit" className="rounded-lg bg-[#D4AF37] px-5 py-2.5 text-xs font-bold text-[#090A0D]">
                  تحديث كلمة المرور
                </button>
              </form>

              {/* Active Sessions */}
              <div className="lg:col-span-2 rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
                <h2 className="font-display text-lg font-bold text-[#F4F4F5]">الجلسات النشطة</h2>
                <div className="divide-y divide-[#1E212B]">
                  {sessions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between py-3 gap-4 text-xs">
                      <div className="space-y-1 min-w-0">
                        <div className="truncate font-medium text-[#F4F4F5]">
                          {s.id === currentSessionId ? 'الجلسة الحالية · ' : ''}
                          {s.user_agent || 'متصفح غير معروف'}
                        </div>
                        <div className="font-mono text-[#9CA3AF]">
                          IP: {s.ip_address} · آخر نشاط: {s.last_active_at.slice(0, 16)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRevokeSession(s.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F3C] px-3 py-1.5 text-red-300 hover:border-red-500/60 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>إنهاء</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
