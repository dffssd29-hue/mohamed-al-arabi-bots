import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  FileCode2,
  Folder,
  Lock,
  Smartphone,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import type { PaymentMethod, Project, User } from '../types';
import { formatPriceLabel } from '../utils/validation';
import type { AppRoute } from './Navbar';

interface ProjectDetailPageProps {
  projectId: number;
  user: User | null;
  paymentMethods: PaymentMethod[];
  onNavigate: (route: AppRoute, param?: string) => void;
  onRefreshBootstrap: () => void;
}

export function ProjectDetailPage({
  projectId,
  user,
  paymentMethods,
  onNavigate,
  onRefreshBootstrap,
}: ProjectDetailPageProps) {
  const [project, setProject] = useState<Project | null>(null);
  const [pendingPayment, setPendingPayment] = useState<{ id: number; status: string; created_at: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');

  // Checkout state
  const [selectedMethodId, setSelectedMethodId] = useState<number>(paymentMethods[0]?.id || 0);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [transactionNote, setTransactionNote] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const loadDetail = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<{
        project: Project;
        pendingPayment: { id: number; status: string; created_at: string } | null;
      }>(`/api/projects/${projectId}`);
      setProject(data.project);
      setPendingPayment(data.pendingPayment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل تفاصيل المشروع');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [projectId, user?.id]);

  useEffect(() => {
    if (!selectedMethodId && paymentMethods.length > 0) {
      setSelectedMethodId(paymentMethods[0].id);
    }
  }, [paymentMethods, selectedMethodId]);

  const handleClaimFree = async () => {
    if (!user) {
      onNavigate('login');
      return;
    }
    setActionMessage('');
    setError('');
    try {
      const res = await apiFetch<{ message: string }>(`/api/projects/${projectId}/claim-free`, {
        method: 'POST',
      });
      setActionMessage(res.message);
      await loadDetail();
      onRefreshBootstrap();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إضافة المشروع');
    }
  };

  const handlePaymentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onNavigate('login');
      return;
    }
    if (!proofFile) {
      setError('يرجى إرفاق صورة إثبات الدفع أولاً');
      return;
    }
    setSubmittingPayment(true);
    setError('');
    setActionMessage('');
    try {
      const fd = new FormData();
      fd.append('projectId', String(projectId));
      fd.append('paymentMethodId', String(selectedMethodId));
      fd.append('transactionNote', transactionNote);
      fd.append('proofImage', proofFile);

      const res = await apiFetch<{ message: string }>('/api/payments/submit', {
        method: 'POST',
        body: fd,
      });
      setActionMessage(res.message);
      setProofFile(null);
      setTransactionNote('');
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال طلب الدفع');
    } finally {
      setSubmittingPayment(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8 space-y-6">
        <div className="h-8 w-48 animate-pulse rounded bg-[#151821]" />
        <div className="h-72 animate-pulse rounded-xl bg-[#111318] border border-[#22252E]" />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 text-center space-y-4">
        <p className="text-lg font-semibold text-[#F4F4F5]">{error || 'المشروع غير موجود'}</p>
        <button
          type="button"
          onClick={() => onNavigate('projects')}
          className="rounded-lg bg-[#D4AF37] px-5 py-2.5 text-sm font-bold text-[#090A0D]"
        >
          العودة للمشاريع
        </button>
      </div>
    );
  }

  const activeMethod = paymentMethods.find((m) => m.id === selectedMethodId) || paymentMethods[0];
  const isDirectVideo =
    project.video_url &&
    (project.video_url.startsWith('/api/public-media/') ||
      project.video_url.endsWith('.mp4') ||
      project.video_url.endsWith('.webm'));

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 space-y-10">
      <button
        type="button"
        onClick={() => onNavigate('projects')}
        className="inline-flex items-center gap-2 text-sm text-[#A1A1AA] hover:text-[#D4AF37]"
      >
        <ArrowRight className="h-4 w-4" />
        <span>العودة إلى المشاريع</span>
      </button>

      {/* Main Split */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-6">
          <div className="overflow-hidden rounded-xl border border-[#22252E] bg-[#111318]">
            <img
              src={project.cover_image || '/src/assets/images/project_whatsapp_commerce_1796327351849.jpg'}
              alt={project.title}
              referrerPolicy="no-referrer"
              className="aspect-[16/10] w-full object-cover"
            />
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
              <span>{project.category}</span>
              <span aria-hidden="true">·</span>
              <span>{project.bot_name}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{project.downloads_count} تنزيل</span>
            </div>
            <h1 className="font-display text-3xl font-bold text-[#F4F4F5]">{project.title}</h1>
            <p className="text-base leading-relaxed text-[#D4D4D8]">{project.description}</p>
          </div>

          {/* Features */}
          {project.features.length > 0 && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#F4F4F5]">مميزات المشروع</h2>
              <ul className="space-y-2.5 text-sm text-[#D4D4D8]">
                {project.features.map((feat, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#D4AF37]" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Usage Guide */}
          {project.usage_guide && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-3">
              <h2 className="font-display text-lg font-bold text-[#F4F4F5]">طريقة التثبيت والاستخدام</h2>
              <div className="whitespace-pre-line text-sm leading-loose text-[#A1A1AA]">
                {project.usage_guide}
              </div>
            </div>
          )}

          {/* Bot Commands Guide */}
          {project.commands_guide && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-3">
              <h2 className="font-display text-lg font-bold text-[#F4F4F5]">أوامر البوت</h2>
              <div className="whitespace-pre-line font-mono text-xs leading-loose text-[#D4D4D8] bg-[#0D0F14] rounded-lg border border-[#1E212B] p-4" dir="auto">
                {project.commands_guide}
              </div>
            </div>
          )}

          {/* Video Explanation */}
          {project.video_url && (
            <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-3">
              <h2 className="font-display text-lg font-bold text-[#F4F4F5]">فيديو شرح التشغيل</h2>
              {isDirectVideo ? (
                <video
                  src={project.video_url}
                  controls
                  className="w-full rounded-lg border border-[#262934] bg-black"
                />
              ) : (
                <a
                  href={project.video_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-sm text-[#D4AF37] underline"
                >
                  فتح فيديو الشرح
                </a>
              )}
            </div>
          )}

          {/* Project Files Structure */}
          <div className="rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F4F4F5]">ملفات المشروع</h2>
              {!project.has_access && (
                <span className="inline-flex items-center gap-1.5 text-xs text-[#D4AF37]">
                  <Lock className="h-3.5 w-3.5" />
                  <span>التنزيل متاح بعد تأكيد الدفع</span>
                </span>
              )}
            </div>
            <div className="divide-y divide-[#1D2029] rounded-lg border border-[#1E212B] bg-[#0D0F14]">
              {(project.files || []).map((file) => (
                <div key={file.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2 font-mono text-[#D4D4D8]" dir="ltr">
                    {file.is_directory ? (
                      <Folder className="h-3.5 w-3.5 text-[#D4AF37]" />
                    ) : (
                      <FileCode2 className="h-3.5 w-3.5 text-[#9CA3AF]" />
                    )}
                    <span>{file.file_path}</span>
                  </div>
                  <span className="font-mono text-[#6B7280] tabular-nums">
                    {file.is_directory ? 'مجلد' : `${file.size_bytes} B`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Sticky Action / Checkout Panel */}
        <div className="lg:col-span-5">
          <div className="sticky top-24 rounded-xl border border-[#22252E] bg-[#111318] p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-[#1E212B] pb-4">
              <span className="text-sm text-[#9CA3AF]">سعر المشروع</span>
              <span className="font-display text-2xl font-bold text-[#D4AF37] tabular-nums">
                {formatPriceLabel(project.is_paid, project.price, project.currency)}
              </span>
            </div>

            {error && (
              <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
                {error}
              </div>
            )}
            {actionMessage && (
              <div className="rounded-lg border border-emerald-900/60 bg-emerald-950/30 p-3 text-xs text-emerald-300">
                {actionMessage}
              </div>
            )}

            {project.has_access ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>لديك صلاحية الوصول الكاملة لهذا المشروع</span>
                </div>

                {!project.is_paid && user && (
                  <button
                    type="button"
                    onClick={handleClaimFree}
                    className="w-full rounded-lg border border-[#2B2F3C] bg-[#161922] px-4 py-2.5 text-xs font-semibold text-[#F4F4F5] hover:border-[#D4AF37]"
                  >
                    حفظ في قائمة مشاريعي
                  </button>
                )}

                <a
                  href={`/api/projects/${project.id}/download`}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158]"
                >
                  <Download className="h-4 w-4" />
                  <span>تنزيل ملفات المشروع (ZIP)</span>
                </a>

                <button
                  type="button"
                  onClick={() => onNavigate('whatsapp', String(project.id))}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#2B2F3C] bg-[#0D0F14] px-5 py-3 text-sm font-medium text-[#F4F4F5] hover:border-[#D4AF37] hover:text-[#D4AF37]"
                >
                  <Smartphone className="h-4 w-4 text-[#D4AF37]" />
                  <span>ربط البوت عبر واتساب</span>
                </button>
              </div>
            ) : pendingPayment && pendingPayment.status === 'pending' ? (
              <div className="space-y-3 rounded-lg border border-amber-800/50 bg-amber-950/20 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                  <Clock className="h-4 w-4" />
                  <span>طلب الدفع قيد المراجعة</span>
                </div>
                <p className="text-xs leading-relaxed text-[#D4D4D8]">
                  تم استلام إثبات التحويل الخاص بك. سيتم فتح ملفات المشروع وإرسال إشعار بريد إلكتروني فور اعتماد المطور.
                </p>
              </div>
            ) : (
              <form onSubmit={handlePaymentSubmit} className="space-y-5">
                {!user && (
                  <div className="rounded-lg border border-[#2A2E3B] bg-[#0D0F14] p-3 text-xs text-[#D4D4D8]">
                    يرجى{' '}
                    <button
                      type="button"
                      onClick={() => onNavigate('login')}
                      className="font-bold text-[#D4AF37] underline"
                    >
                      تسجيل الدخول
                    </button>{' '}
                    أو{' '}
                    <button
                      type="button"
                      onClick={() => onNavigate('register')}
                      className="font-bold text-[#D4AF37] underline"
                    >
                      إنشاء حساب
                    </button>{' '}
                    لتقديم طلب الشراء ورفع إثبات الدفع.
                  </div>
                )}

                <div className="space-y-2">
                  <label htmlFor="payment-method" className="block text-xs font-medium text-[#D4D4D8]">
                    وسيلة الدفع
                  </label>
                  <select
                    id="payment-method"
                    value={selectedMethodId}
                    onChange={(e) => setSelectedMethodId(Number(e.target.value))}
                    className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
                  >
                    {paymentMethods.map((pm) => (
                      <option key={pm.id} value={pm.id}>
                        {pm.name}
                      </option>
                    ))}
                  </select>
                </div>

                {activeMethod && (
                  <div className="rounded-lg border border-[#262934] bg-[#0D0F14] p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#9CA3AF]">رقم التحويل:</span>
                      <span className="font-mono text-sm font-bold text-[#D4AF37] tabular-nums" dir="ltr">
                        {activeMethod.account_number}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#A1A1AA]">
                      {activeMethod.instructions}
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  <label htmlFor="proof-upload" className="block text-xs font-medium text-[#D4D4D8]">
                    صورة إثبات الدفع (لقطة شاشة التحويل)
                  </label>
                  <label
                    htmlFor="proof-upload"
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#343846] bg-[#0D0F14] px-4 py-4 text-xs text-[#A1A1AA] hover:border-[#D4AF37]"
                  >
                    <Upload className="h-4 w-4 text-[#D4AF37]" />
                    <span>{proofFile ? proofFile.name : 'اختر صورة الإثبات (JPG / PNG / WebP)'}</span>
                  </label>
                  <input
                    id="proof-upload"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                  />
                </div>

                <div className="space-y-2">
                  <label htmlFor="tx-note" className="block text-xs font-medium text-[#D4D4D8]">
                    ملاحظات إضافية (رقم المحوّل منه أو رقم العملية - اختياري)
                  </label>
                  <input
                    id="tx-note"
                    type="text"
                    value={transactionNote}
                    onChange={(e) => setTransactionNote(e.target.value)}
                    placeholder="مثال: تم التحويل من رقم 010xxxxxxxx"
                    className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3 py-2 text-sm text-[#F4F4F5] placeholder-[#6B7280] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingPayment || !user}
                  className="w-full rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submittingPayment ? 'جاري إرسال الطلب...' : 'إرسال طلب الدفع للمراجعة'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
