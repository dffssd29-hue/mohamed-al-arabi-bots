import { db } from './db.ts';
import { OTP_EXPIRY_MINUTES } from '../src/utils/validation.ts';

export const EMAILJS_SERVICE_ID = 'service_3p7bgca';
export const EMAILJS_TEMPLATE_ID = 'template_752v91k';
export const EMAILJS_PUBLIC_KEY = 'LfZ3OOdU0yUpjZBbG';

export interface EmailJsDispatchPayload {
  serviceId: string;
  templateId: string;
  publicKey: string;
  templateParams: Record<string, string>;
}

export function getMailConfig(): {
  serviceId: string;
  templateId: string;
  publicKey: string;
  senderName: string;
  source: 'emailjs';
} {
  const senderSetting = db
    .prepare("SELECT value FROM site_settings WHERE key = 'email_sender_name'")
    .get() as { value: string } | undefined;

  return {
    serviceId: EMAILJS_SERVICE_ID,
    templateId: EMAILJS_TEMPLATE_ID,
    publicKey: EMAILJS_PUBLIC_KEY,
    senderName: senderSetting?.value?.trim() || 'MOHAMMED EL ARABY',
    source: 'emailjs',
  };
}

export function isEmailServiceConfigured(): boolean {
  return Boolean(EMAILJS_SERVICE_ID && EMAILJS_TEMPLATE_ID && EMAILJS_PUBLIC_KEY);
}

export function buildEmailJsPayload(params: {
  to: string;
  name: string;
  code?: string;
  subject: string;
  message: string;
}): EmailJsDispatchPayload {
  const cfg = getMailConfig();
  const code = params.code || '';
  const expiryLabel = `${OTP_EXPIRY_MINUTES} دقائق`;

  return {
    serviceId: cfg.serviceId,
    templateId: cfg.templateId,
    publicKey: cfg.publicKey,
    templateParams: {
      email: params.to,
      to_email: params.to,
      user_email: params.to,
      recipient: params.to,
      name: params.name,
      to_name: params.name,
      user_name: params.name,
      from_name: cfg.senderName,
      app_name: cfg.senderName,
      passcode: code,
      otp: code,
      code,
      verification_code: code,
      time: expiryLabel,
      expiry_minutes: String(OTP_EXPIRY_MINUTES),
      subject: params.subject,
      message: params.message,
    },
  };
}

export function buildVerificationEmailPayload(to: string, name: string, code: string): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name,
    code,
    subject: 'كود تأكيد البريد الإلكتروني - MOHAMMED EL ARABY',
    message: `مرحباً ${name}، رمز تأكيد حسابك هو ${code} وهو صالح لمدة ${OTP_EXPIRY_MINUTES} دقائق وللاستخدام مرة واحدة فقط.`,
  });
}

export function buildPasswordResetEmailPayload(to: string, name: string, code: string): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name,
    code,
    subject: 'استعادة كلمة المرور - MOHAMMED EL ARABY',
    message: `مرحباً ${name}، رمز استعادة كلمة المرور هو ${code} وهو صالح لمدة ${OTP_EXPIRY_MINUTES} دقائق وللاستخدام مرة واحدة فقط.`,
  });
}

export function buildTestEmailPayload(to: string): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name: 'Developer Test',
    code: '101010',
    subject: 'رسالة اختبار EmailJS - MOHAMMED EL ARABY',
    message: 'تم اختبار ربط EmailJS بنجاح مع منصة MOHAMMED EL ARABY.',
  });
}

export function buildWelcomeEmailPayload(to: string, name: string): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name,
    subject: 'مرحباً بك في منصة MOHAMMED EL ARABY',
    message: `أهلاً بك يا ${name}، تم تفعيل حسابك بنجاح ويمكنك الآن استخدام جميع خدمات المنصة.`,
  });
}

export function buildPaymentApprovedEmailPayload(
  to: string,
  name: string,
  projectTitle: string,
  amountText: string
): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name,
    subject: `تم تفعيل مشروعك: ${projectTitle}`,
    message: `مرحباً ${name}، تم قبول طلب الدفع لمشروع "${projectTitle}" بقيمة ${amountText} وأصبح المشروع متاحاً للتنزيل من لوحتك.`,
  });
}

export function buildPaymentRejectedEmailPayload(
  to: string,
  name: string,
  projectTitle: string,
  reason: string
): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name,
    subject: `تحديث طلب الدفع: ${projectTitle}`,
    message: `مرحباً ${name}، لم يتم قبول طلب الدفع لمشروع "${projectTitle}". ${reason ? `السبب: ${reason}` : ''}`,
  });
}

export function buildTicketReplyEmailPayload(
  to: string,
  name: string,
  ticketSubject: string,
  replyPreview: string
): EmailJsDispatchPayload {
  return buildEmailJsPayload({
    to,
    name,
    subject: `رد على تذكرة الدعم: ${ticketSubject}`,
    message: `مرحباً ${name}، أضاف المطور رداً جديداً على تذكرتك "${ticketSubject}": ${replyPreview}`,
  });
}
