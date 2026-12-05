import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Send, Ticket, Upload } from 'lucide-react';
import { apiFetch } from '../api/client';
import type { SupportTicket, TicketReply, User } from '../types';
import type { AppRoute } from './Navbar';

interface SupportPageProps {
  user: User | null;
  initialTicketId?: number;
  onNavigate: (route: AppRoute) => void;
}

const TICKET_STATUS_LABEL: Record<SupportTicket['status'], string> = {
  new: 'جديدة',
  in_review: 'قيد المراجعة',
  replied: 'تم الرد',
  closed: 'مغلقة',
};

export function SupportPage({ user, initialTicketId, onNavigate }: SupportPageProps) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(initialTicketId || null);
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);
  const [replies, setReplies] = useState<TicketReply[]>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // New ticket form
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('مشكلة تقنية');
  const [message, setMessage] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);

  // Reply form
  const [replyText, setReplyText] = useState('');
  const [replyFile, setReplyFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadTickets = async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ tickets: SupportTicket[] }>('/api/tickets');
      setTickets(res.tickets);
      if (!selectedId && res.tickets.length > 0 && !showCreateForm) {
        setSelectedId(res.tickets[0].id);
      }
    } catch {
      // ignore
    }
  };

  const loadThread = async (ticketId: number) => {
    try {
      const res = await apiFetch<{ ticket: SupportTicket; replies: TicketReply[] }>(`/api/tickets/${ticketId}`);
      setActiveTicket(res.ticket);
      setReplies(res.replies);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (user) {
      loadTickets();
    }
  }, [user?.id]);

  useEffect(() => {
    if (selectedId && user) {
      loadThread(selectedId);
    }
  }, [selectedId, user?.id]);

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center space-y-4">
        <Ticket className="mx-auto h-10 w-10 text-[#D4AF37]" />
        <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">نظام تذاكر الدعم الفني</h1>
        <p className="text-sm text-[#9CA3AF]">
          الدعم الفني متاح عبر نظام التذاكر الموثق. يرجى تسجيل الدخول لفتح تذكرة أو متابعة تذاكرك الحالية.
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

  const handleCreateTicket = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('subject', subject);
      fd.append('category', category);
      fd.append('message', message);
      if (attachment) fd.append('attachment', attachment);
      const res = await apiFetch<{ ticket: SupportTicket }>('/api/tickets', {
        method: 'POST',
        body: fd,
      });
      setSubject('');
      setMessage('');
      setAttachment(null);
      setShowCreateForm(false);
      await loadTickets();
      setSelectedId(res.ticket.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال التذكرة');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReplySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !replyText.trim()) return;
    setSubmitting(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('message', replyText);
      if (replyFile) fd.append('attachment', replyFile);
      const res = await apiFetch<{ replies: TicketReply[] }>(`/api/tickets/${activeTicket.id}/replies`, {
        method: 'POST',
        body: fd,
      });
      setReplies(res.replies);
      setReplyText('');
      setReplyFile(null);
      await loadTickets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرد');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E212B] pb-6">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-bold text-[#F4F4F5]">الدعم الفني بالتذاكر</h1>
          <p className="text-sm text-[#9CA3AF]">
            افتح تذكرة جديدة وتابع ردود المطور وتحديثات الحالة وإشعارات البريد الإلكتروني.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((prev) => !prev)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-2.5 text-xs font-bold text-[#090A0D] hover:bg-[#E5C158]"
        >
          <Plus className="h-4 w-4" />
          <span>{showCreateForm ? 'عرض تذاكري' : 'إنشاء تذكرة جديدة'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
          {error}
        </div>
      )}

      {showCreateForm ? (
        <form onSubmit={handleCreateTicket} className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4 max-w-2xl">
          <h2 className="font-display text-xl font-bold text-[#F4F4F5]">تذكرة دعم فني جديدة</h2>

          <div className="space-y-1.5">
            <label htmlFor="t-subject" className="block text-xs font-medium text-[#D4D4D8]">عنوان المشكلة</label>
            <input
              id="t-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="مثال: استفسار حول تشغيل بوت المتجر"
              className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="t-cat" className="block text-xs font-medium text-[#D4D4D8]">نوع المشكلة</label>
            <select
              id="t-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
            >
              <option value="مشكلة تقنية">مشكلة تقنية</option>
              <option value="ربط واتساب">ربط واتساب</option>
              <option value="الدفع والاشتراكات">الدفع والاشتراكات</option>
              <option value="استفسار عام">استفسار عام</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="t-msg" className="block text-xs font-medium text-[#D4D4D8]">تفاصيل المشكلة</label>
            <textarea
              id="t-msg"
              required
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="اشرح المشكلة أو الاستفسار بالتفصيل..."
              className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="t-img" className="block text-xs font-medium text-[#D4D4D8]">إرفاق صورة (اختياري)</label>
            <label
              htmlFor="t-img"
              className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#343846] bg-[#0D0F14] px-4 py-3 text-xs text-[#A1A1AA]"
            >
              <Upload className="h-4 w-4 text-[#D4AF37]" />
              <span>{attachment ? attachment.name : 'اختر صورة توضيحية'}</span>
            </label>
            <input
              id="t-img"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => setAttachment(e.target.files?.[0] || null)}
            />
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#D4AF37] px-6 py-2.5 text-sm font-bold text-[#090A0D]"
            >
              {submitting ? 'جاري الإرسال...' : 'إرسال التذكرة'}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded-lg border border-[#2B2F3C] px-4 py-2.5 text-sm text-[#A1A1AA]"
            >
              إلغاء
            </button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-3">
            {tickets.length === 0 ? (
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 text-center text-sm text-[#9CA3AF]">
                لا توجد تذاكر حالياً. اضغط على "إنشاء تذكرة جديدة" للبدء.
              </div>
            ) : (
              tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full rounded-xl border p-4 text-right transition-colors ${
                    selectedId === t.id
                      ? 'border-[#D4AF37] bg-[#161922]'
                      : 'border-[#22252E] bg-[#111318] hover:border-[#343846]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
                    <span>{t.category}</span>
                    <span className="text-[#D4AF37]">{TICKET_STATUS_LABEL[t.status]}</span>
                  </div>
                  <div className="mt-1 font-semibold text-sm text-[#F4F4F5]">{t.subject}</div>
                  <div className="mt-1 font-mono text-[11px] text-[#6B7280] tabular-nums">
                    #{t.id} · {t.updated_at.slice(0, 16)}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-8">
            {activeTicket ? (
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-6">
                <div className="border-b border-[#1E212B] pb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-[#9CA3AF]">
                      تذكرة #{activeTicket.id} · {activeTicket.category}
                    </div>
                    <h2 className="font-display text-xl font-bold text-[#F4F4F5]">{activeTicket.subject}</h2>
                  </div>
                  <span className="text-xs font-semibold text-[#D4AF37]">
                    الحالة: {TICKET_STATUS_LABEL[activeTicket.status]}
                  </span>
                </div>

                {/* Original message */}
                <div className="rounded-lg border border-[#22252E] bg-[#0D0F14] p-4 space-y-3">
                  <div className="text-xs text-[#9CA3AF]">تفاصيل المشكلة · {activeTicket.created_at.slice(0, 16)}</div>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-[#E5E7EB]">
                    {activeTicket.message}
                  </p>
                  {activeTicket.attachment_path && (
                    <img
                      src={activeTicket.attachment_path}
                      alt="مرفق التذكرة"
                      className="max-h-64 rounded-lg border border-[#262934] object-contain"
                    />
                  )}
                </div>

                {/* Replies */}
                <div className="space-y-3">
                  {replies.map((r) => (
                    <div
                      key={r.id}
                      className={`rounded-lg border p-4 space-y-2 ${
                        r.sender_role === 'developer'
                          ? 'border-[#D4AF37]/40 bg-[#161922]'
                          : 'border-[#22252E] bg-[#0D0F14]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className={r.sender_role === 'developer' ? 'font-bold text-[#D4AF37]' : 'text-[#D4D4D8]'}>
                          {r.sender_name}
                        </span>
                        <span className="font-mono text-[#6B7280] tabular-nums">{r.created_at.slice(0, 16)}</span>
                      </div>
                      <p className="whitespace-pre-line text-sm text-[#E5E7EB]">{r.message}</p>
                      {r.attachment_path && (
                        <img
                          src={r.attachment_path}
                          alt="مرفق الرد"
                          className="max-h-56 rounded-lg border border-[#262934]"
                        />
                      )}
                    </div>
                  ))}
                </div>

                {activeTicket.status !== 'closed' ? (
                  <form onSubmit={handleReplySubmit} className="border-t border-[#1E212B] pt-4 space-y-3">
                    <label htmlFor="t-reply" className="block text-xs font-medium text-[#D4D4D8]">
                      إرسال رد إضافي داخل التذكرة
                    </label>
                    <textarea
                      id="t-reply"
                      rows={3}
                      required
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="اكتب ردك هنا..."
                      className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5]"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="cursor-pointer text-xs text-[#A1A1AA] hover:text-[#D4AF37]">
                        <span>{replyFile ? replyFile.name : '+ إرفاق صورة للرد'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          onChange={(e) => setReplyFile(e.target.files?.[0] || null)}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-2 text-xs font-bold text-[#090A0D]"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>إرسال الرد</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="rounded-lg border border-[#22252E] bg-[#0D0F14] p-3 text-center text-xs text-[#9CA3AF]">
                    هذه التذكرة مغلقة. يمكنك فتح تذكرة جديدة عند الحاجة.
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-[#22252E] bg-[#111318] p-10 text-center text-sm text-[#9CA3AF]">
                اختر تذكرة من القائمة لعرض تفاصيلها والردود.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
