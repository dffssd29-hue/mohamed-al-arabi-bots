import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  KeyRound,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, setMemoryUserToken } from '../api/client';
import type { User } from '../types';
import { sendViaEmailJs, type EmailJsDispatchPayload } from '../utils/emailjs';
import type { AppRoute } from './Navbar';

type AuthMode =
  | 'login'
  | 'register'
  | 'verify-email'
  | 'resend-code'
  | 'forgot-password'
  | 'reset-password';

interface AuthViewsProps {
  mode: AuthMode;
  pendingEmail: string;
  emailConfigured: boolean;
  onSetPendingEmail: (email: string) => void;
  onAuthSuccess: (user: User) => void;
  onNavigate: (route: AppRoute) => void;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'text' in err) {
    return String((err as { text: unknown }).text || fallback);
  }
  return fallback;
}

export function AuthViews({
  mode,
  pendingEmail,
  onSetPendingEmail,
  onAuthSuccess,
  onNavigate,
}: AuthViewsProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState(pendingEmail || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [resendPurpose, setResendPurpose] = useState<'verify_email' | 'reset_password'>('verify_email');

  const [expiresInMinutes, setExpiresInMinutes] = useState(10);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    if (pendingEmail && !email) {
      setEmail(pendingEmail);
    }
  }, [pendingEmail, email]);

  useEffect(() => {
    let active = true;
    apiFetch<{ emailConfigured: boolean; expiresInMinutes: number }>('/api/auth/email-status')
      .then((res) => {
        if (!active) return;
        if (res.expiresInMinutes) setExpiresInMinutes(res.expiresInMinutes);
      })
      .catch(() => {
        // default 10 minutes
      });
    return () => {
      active = false;
    };
  }, [mode]);

  const switchAuthRoute = (target: AppRoute) => {
    setError('');
    setWarning('');
    setInfo('');
    onNavigate(target);
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setWarning('');
    setInfo('');
    try {
      const res = await apiFetch<{
        requiresVerification: boolean;
        email: string;
        emailConfigured: boolean;
        expiresInMinutes?: number;
        emailDispatch: EmailJsDispatchPayload;
        message: string;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, confirmPassword }),
      });

      const minutes = res.expiresInMinutes || expiresInMinutes;
      setExpiresInMinutes(minutes);
      onSetPendingEmail(res.email);
      setEmail(res.email);

      try {
        await sendViaEmailJs(res.emailDispatch);
        setInfo(`تم إنشاء الحساب وإرسال رمز التحقق المكون من 6 أرقام إلى بريدك الإلكتروني (صالح لمدة ${minutes} دقائق).`);
      } catch (mailErr) {
        setWarning(
          `تم تسجيل بيانات الحساب بانتظار التفعيل، ولكن تعذر إرسال البريد عبر EmailJS: ${extractErrorMessage(
            mailErr,
            'خطأ في الاتصال بخدمة البريد'
          )}`
        );
      }
      onNavigate('verify-email');
    } catch (err) {
      setError(extractErrorMessage(err, 'تعذر إنشاء الحساب'));
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setWarning('');
    setInfo('');
    try {
      const res = await apiFetch<{ user: User; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setMemoryUserToken(res.token);
      onAuthSuccess(res.user);
      onNavigate('dashboard');
    } catch (err) {
      const eObj = err as Error & { payload?: { requiresVerification?: boolean; email?: string } };
      if (eObj.payload?.requiresVerification && eObj.payload.email) {
        onSetPendingEmail(eObj.payload.email);
        setEmail(eObj.payload.email);
        setWarning(eObj.message);
        onNavigate('verify-email');
      } else {
        setError(eObj.message || 'فشل تسجيل الدخول');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmail = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setWarning('');
    setInfo('');
    try {
      const res = await apiFetch<{
        user: User;
        token: string;
        emailDispatch?: EmailJsDispatchPayload;
      }>('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ email: email || pendingEmail, code }),
      });
      setMemoryUserToken(res.token);
      if (res.emailDispatch) {
        sendViaEmailJs(res.emailDispatch).catch(() => {});
      }
      onAuthSuccess(res.user);
      onNavigate('dashboard');
    } catch (err) {
      setError(extractErrorMessage(err, 'تعذر التحقق من الرمز'));
    } finally {
      setLoading(false);
    }
  };

  const handleResendSubmit = async (purposeOverride?: 'verify_email' | 'reset_password') => {
    const targetPurpose = purposeOverride || resendPurpose;
    setLoading(true);
    setError('');
    setWarning('');
    setInfo('');
    try {
      const res = await apiFetch<{
        emailConfigured: boolean;
        expiresInMinutes?: number;
        emailDispatch: EmailJsDispatchPayload;
        message: string;
      }>('/api/auth/resend-code', {
        method: 'POST',
        body: JSON.stringify({ email: email || pendingEmail, purpose: targetPurpose }),
      });
      const minutes = res.expiresInMinutes || expiresInMinutes;
      setExpiresInMinutes(minutes);

      try {
        await sendViaEmailJs(res.emailDispatch);
        setInfo(`تم إرسال رمز تحقق جديد صالح لمدة ${minutes} دقائق إلى بريدك الإلكتروني عبر EmailJS.`);
      } catch (mailErr) {
        setError(
          `تعذر إرسال الرمز عبر EmailJS: ${extractErrorMessage(mailErr, 'يرجى التحقق من الاتصال والمحاولة مجدداً')}`
        );
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'تعذر إعادة إرسال الرمز'));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotRequest = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setWarning('');
    setInfo('');
    try {
      const res = await apiFetch<{
        emailConfigured: boolean;
        expiresInMinutes?: number;
        emailDispatch: EmailJsDispatchPayload;
        message: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      const minutes = res.expiresInMinutes || expiresInMinutes;
      setExpiresInMinutes(minutes);
      onSetPendingEmail(email);

      try {
        await sendViaEmailJs(res.emailDispatch);
        setInfo(`تم إرسال رمز استعادة كلمة المرور إلى بريدك الإلكتروني (صالح لمدة ${minutes} دقائق).`);
        onNavigate('reset-password');
      } catch (mailErr) {
        setError(`تعذر إرسال رمز الاستعادة عبر EmailJS: ${extractErrorMessage(mailErr, 'حاول مجدداً')}`);
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'تعذر إرسال طلب الاستعادة'));
    } finally {
      setLoading(false);
    }
  };

  const handleResetConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setWarning('');
    setInfo('');
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          email: email || pendingEmail,
          code,
          newPassword: password,
          confirmPassword,
        }),
      });
      setInfo(res.message);
      setPassword('');
      setConfirmPassword('');
      setCode('');
      onNavigate('login');
    } catch (err) {
      setError(extractErrorMessage(err, 'تعذر تحديث كلمة المرور'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-14 sm:px-6">
      <div className="rounded-xl border border-[#22252E] bg-[#111318] p-7 space-y-6">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-bold text-[#F4F4F5]">
            {mode === 'login' && 'تسجيل الدخول'}
            {mode === 'register' && 'إنشاء حساب جديد'}
            {mode === 'verify-email' && 'تأكيد البريد الإلكتروني'}
            {mode === 'resend-code' && 'إعادة إرسال رمز التحقق'}
            {mode === 'forgot-password' && 'استعادة كلمة المرور'}
            {mode === 'reset-password' && 'تعيين كلمة المرور الجديدة'}
          </h1>
          <p className="text-xs leading-relaxed text-[#9CA3AF]">
            {mode === 'login' && 'ادخل عبر بريدك الإلكتروني المؤكد للوصول إلى حسابك ومشاريعك.'}
            {mode === 'register' && 'التسجيل متاح بالبريد الإلكتروني فقط دون الحاجة لرقم هاتف.'}
            {mode === 'verify-email' &&
              `أدخل رمز التحقق المكون من 6 أرقام المرسل إلى بريدك الإلكتروني (صالح لمدة ${expiresInMinutes} دقائق ومرة واحدة فقط).`}
            {mode === 'resend-code' &&
              `اطلب إرسال رمز تحقق جديد من 6 أرقام صالح لمدة ${expiresInMinutes} دقائق ويُستخدم لمرة واحدة فقط.`}
            {mode === 'forgot-password' &&
              `أدخل بريدك الإلكتروني المسجل لاستلام رمز استعادة كلمة المرور (صالح لمدة ${expiresInMinutes} دقائق).`}
            {mode === 'reset-password' &&
              `أدخل رمز الاستعادة المكون من 6 أرقام ثم اختر كلمة مرور جديدة لحسابك.`}
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {warning && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-800/70 bg-amber-950/35 p-3 text-xs leading-relaxed text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{warning}</span>
          </div>
        )}

        {info && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/30 p-3 text-xs leading-relaxed text-emerald-300">
            <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{info}</span>
          </div>
        )}

        {mode === 'register' && (
          <form onSubmit={handleRegister} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="reg-name" className="block text-xs font-medium text-[#D4D4D8]">
                الاسم الكامل
              </label>
              <input
                id="reg-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: أحمد محمد"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reg-email" className="block text-xs font-medium text-[#D4D4D8]">
                البريد الإلكتروني
              </label>
              <input
                id="reg-email"
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reg-pass" className="block text-xs font-medium text-[#D4D4D8]">
                كلمة المرور (8 أحرف وأرقام على الأقل)
              </label>
              <input
                id="reg-pass"
                type="password"
                required
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reg-pass2" className="block text-xs font-medium text-[#D4D4D8]">
                تأكيد كلمة المرور
              </label>
              <input
                id="reg-pass2"
                type="password"
                required
                dir="ltr"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:opacity-50"
            >
              {loading ? 'جاري التسجيل والإرسال...' : 'إنشاء الحساب وإرسال رمز التحقق'}
            </button>

            <div className="text-center text-xs text-[#9CA3AF]">
              لديك حساب بالفعل؟{' '}
              <button type="button" onClick={() => switchAuthRoute('login')} className="text-[#D4AF37] hover:underline">
                تسجيل الدخول
              </button>
            </div>
          </form>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-xs font-medium text-[#D4D4D8]">
                البريد الإلكتروني
              </label>
              <input
                id="login-email"
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="login-pass" className="block text-xs font-medium text-[#D4D4D8]">
                  كلمة المرور
                </label>
                <button
                  type="button"
                  onClick={() => switchAuthRoute('forgot-password')}
                  className="text-xs text-[#D4AF37] hover:underline"
                >
                  نسيت كلمة المرور؟
                </button>
              </div>
              <input
                id="login-pass"
                type="password"
                required
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:opacity-50"
            >
              {loading ? 'جاري التحقق...' : 'دخول إلى الحساب'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9CA3AF]">
              <span>
                ليس لديك حساب؟{' '}
                <button
                  type="button"
                  onClick={() => switchAuthRoute('register')}
                  className="text-[#D4AF37] hover:underline"
                >
                  إنشاء حساب جديد
                </button>
              </span>
              <button
                type="button"
                onClick={() => switchAuthRoute('verify-email')}
                className="text-[#D4AF37] hover:underline"
              >
                تفعيل حساب برمز تحقق
              </button>
            </div>
          </form>
        )}

        {mode === 'verify-email' && (
          <form onSubmit={handleVerifyEmail} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="ver-email" className="block text-xs font-medium text-[#D4D4D8]">
                البريد الإلكتروني
              </label>
              <input
                id="ver-email"
                type="email"
                required
                dir="ltr"
                value={email || pendingEmail}
                onChange={(e) => {
                  setEmail(e.target.value);
                  onSetPendingEmail(e.target.value);
                }}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ver-code" className="block text-xs font-medium text-[#D4D4D8]">
                رمز التحقق (6 أرقام — صالح لمدة {expiresInMinutes} دقائق ومرة واحدة)
              </label>
              <input
                id="ver-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                dir="ltr"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-3 text-center font-mono text-xl tracking-[0.4em] text-[#D4AF37] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#1E212B] bg-[#0D0F14] px-3 py-2 text-[11px] text-[#9CA3AF]">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[#D4AF37]" />
                <span>صلاحية الرمز: {expiresInMinutes} دقائق</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[#D4AF37]" />
                <span>يُستخدم مرة واحدة فقط</span>
              </span>
            </div>

            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:opacity-50"
            >
              {loading ? 'جاري التحقق...' : 'تأكيد وتفعيل الحساب'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => switchAuthRoute('resend-code')}
                className="text-[#D4AF37] hover:underline"
              >
                إعادة إرسال رمز التحقق
              </button>
              <button
                type="button"
                onClick={() => switchAuthRoute('login')}
                className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F4F4F5]"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>العودة للدخول</span>
              </button>
            </div>
          </form>
        )}

        {mode === 'resend-code' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleResendSubmit();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label htmlFor="resend-email" className="block text-xs font-medium text-[#D4D4D8]">
                البريد الإلكتروني المسجل
              </label>
              <input
                id="resend-email"
                type="email"
                required
                dir="ltr"
                value={email || pendingEmail}
                onChange={(e) => {
                  setEmail(e.target.value);
                  onSetPendingEmail(e.target.value);
                }}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="resend-purpose" className="block text-xs font-medium text-[#D4D4D8]">
                نوع الرمز المطلوب
              </label>
              <select
                id="resend-purpose"
                value={resendPurpose}
                onChange={(e) => setResendPurpose(e.target.value as 'verify_email' | 'reset_password')}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              >
                <option value="verify_email">رمز تأكيد البريد وتفعيل الحساب</option>
                <option value="reset_password">رمز استعادة كلمة المرور</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              <span>{loading ? 'جاري الإرسال...' : 'إرسال رمز تحقق جديد'}</span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => switchAuthRoute(resendPurpose === 'reset_password' ? 'reset-password' : 'verify-email')}
                className="text-[#D4AF37] hover:underline"
              >
                {resendPurpose === 'reset_password' ? 'إدخال رمز الاستعادة' : 'إدخال رمز التأكيد'}
              </button>
              <button
                type="button"
                onClick={() => switchAuthRoute('login')}
                className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F4F4F5]"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>العودة للدخول</span>
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot-password' && (
          <form onSubmit={handleForgotRequest} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="fp-email" className="block text-xs font-medium text-[#D4D4D8]">
                البريد الإلكتروني المسجل
              </label>
              <input
                id="fp-email"
                type="email"
                required
                dir="ltr"
                value={email || pendingEmail}
                onChange={(e) => {
                  setEmail(e.target.value);
                  onSetPendingEmail(e.target.value);
                }}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" />
              <span>{loading ? 'جاري الإرسال...' : 'إرسال رمز استعادة كلمة المرور'}</span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => switchAuthRoute('reset-password')}
                className="text-[#D4AF37] hover:underline"
              >
                لدي رمز استعادة بالفعل
              </button>
              <button
                type="button"
                onClick={() => switchAuthRoute('login')}
                className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F4F4F5]"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>العودة للدخول</span>
              </button>
            </div>
          </form>
        )}

        {mode === 'reset-password' && (
          <form onSubmit={handleResetConfirm} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="rp-email" className="block text-xs font-medium text-[#D4D4D8]">
                البريد الإلكتروني
              </label>
              <input
                id="rp-email"
                type="email"
                required
                dir="ltr"
                value={email || pendingEmail}
                onChange={(e) => {
                  setEmail(e.target.value);
                  onSetPendingEmail(e.target.value);
                }}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rp-code" className="block text-xs font-medium text-[#D4D4D8]">
                رمز الاستعادة (6 أرقام — صالح لمدة {expiresInMinutes} دقائق ومرة واحدة)
              </label>
              <input
                id="rp-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                dir="ltr"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-center font-mono text-lg tracking-[0.35em] text-[#D4AF37] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rp-pass" className="block text-xs font-medium text-[#D4D4D8]">
                كلمة المرور الجديدة (8 أحرف وأرقام على الأقل)
              </label>
              <input
                id="rp-pass"
                type="password"
                required
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rp-pass2" className="block text-xs font-medium text-[#D4D4D8]">
                تأكيد كلمة المرور الجديدة
              </label>
              <input
                id="rp-pass2"
                type="password"
                required
                dir="ltr"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-lg border border-[#262934] bg-[#0D0F14] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full rounded-lg bg-[#D4AF37] px-5 py-3 text-sm font-bold text-[#090A0D] transition-colors hover:bg-[#E5C158] disabled:opacity-50"
            >
              {loading ? 'جاري التحديث...' : 'حفظ كلمة المرور الجديدة'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setResendPurpose('reset_password');
                  switchAuthRoute('resend-code');
                }}
                className="text-[#D4AF37] hover:underline"
              >
                إعادة إرسال رمز الاستعادة
              </button>
              <button
                type="button"
                onClick={() => switchAuthRoute('login')}
                className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F4F4F5]"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>العودة للدخول</span>
              </button>
            </div>
          </form>
        )}

        <div className="border-t border-[#1E212B] pt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] text-[#9CA3AF]">
          <button
            type="button"
            onClick={() => switchAuthRoute('register')}
            className={mode === 'register' ? 'text-[#D4AF37] font-semibold' : 'hover:text-[#F4F4F5]'}
          >
            التسجيل
          </button>
          <button
            type="button"
            onClick={() => switchAuthRoute('verify-email')}
            className={mode === 'verify-email' ? 'text-[#D4AF37] font-semibold' : 'hover:text-[#F4F4F5]'}
          >
            تأكيد البريد
          </button>
          <button
            type="button"
            onClick={() => switchAuthRoute('resend-code')}
            className={mode === 'resend-code' ? 'text-[#D4AF37] font-semibold' : 'hover:text-[#F4F4F5]'}
          >
            إعادة إرسال الرمز
          </button>
          <button
            type="button"
            onClick={() => switchAuthRoute('forgot-password')}
            className={
              mode === 'forgot-password' || mode === 'reset-password'
                ? 'text-[#D4AF37] font-semibold'
                : 'hover:text-[#F4F4F5]'
            }
          >
            استعادة كلمة المرور
          </button>
        </div>
      </div>
    </div>
  );
}
