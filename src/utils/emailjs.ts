import emailjs from '@emailjs/browser';

export const EMAILJS_DEFAULT_SERVICE_ID = 'service_3p7bgca';
export const EMAILJS_DEFAULT_TEMPLATE_ID = 'template_752v91k';
export const EMAILJS_DEFAULT_PUBLIC_KEY = 'LfZ3OOdU0yUpjZBbG';

export interface EmailJsDispatchPayload {
  serviceId: string;
  templateId: string;
  publicKey: string;
  templateParams: Record<string, string>;
}

export async function sendViaEmailJs(payload: EmailJsDispatchPayload): Promise<void> {
  const serviceId = payload.serviceId || EMAILJS_DEFAULT_SERVICE_ID;
  const templateId = payload.templateId || EMAILJS_DEFAULT_TEMPLATE_ID;
  const publicKey = payload.publicKey || EMAILJS_DEFAULT_PUBLIC_KEY;

  await emailjs.send(serviceId, templateId, payload.templateParams, {
    publicKey,
  });
}
