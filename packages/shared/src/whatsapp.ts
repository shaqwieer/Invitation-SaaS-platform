/**
 * WhatsApp delivery without the Business API.
 *
 * The product's central promise, and the first objection a Gulf host raises:
 * «هل تُرسل الدعوات من رقمي أنا؟» — yes. We never send anything. We build a
 * `wa.me` deep link per guest, pre-filled with their name and their private
 * URL, and the host taps it. The message leaves the host's own number, from
 * their own WhatsApp, which is why open rates are what they are.
 */
import { toWhatsAppNumber } from './phone.js';

export interface MessageVariables {
  /** Guest's name, as the host entered it. */
  name: string;
  /** Absolute invite URL. */
  url: string;
  eventTitle?: string;
  hostName?: string;
  /** Pre-formatted for the message's locale — this module does not format dates. */
  eventDate?: string;
  venue?: string;
}

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

/**
 * Substitute {{name}}, {{url}} and friends into a host's template.
 *
 * An unknown placeholder is left verbatim rather than replaced with "undefined":
 * a host who typed `{{ time }}` should see their own text and notice, not send
 * three hundred people the word "undefined".
 */
export function renderMessage(template: string, vars: MessageVariables): string {
  const lookup = vars as unknown as Record<string, string | undefined>;

  return template.replace(PLACEHOLDER, (match, key: string) => {
    const value = lookup[key];
    return value === undefined ? match : value;
  });
}

/**
 * Build the deep link the host taps.
 *
 * `wa.me/<digits>` — no '+', no spaces, no punctuation, or WhatsApp fails to
 * resolve the contact. The message goes through encodeURIComponent so Arabic
 * text, newlines and the URL's own characters all survive the query string.
 */
export function buildWhatsAppLink(phoneE164: string, message: string): string {
  const digits = toWhatsAppNumber(phoneE164);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** The guest-facing URL. Kept in one place so it cannot drift between callers. */
export function buildInviteUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/invite/${token}`;
}

export interface BuildInvitePayload {
  phone: string;
  name: string;
  token: string;
  template: string;
  baseUrl: string;
  extras?: Omit<MessageVariables, 'name' | 'url'>;
}

export interface InviteLink {
  url: string;
  message: string;
  whatsappUrl: string;
}

export function buildInviteLink(payload: BuildInvitePayload): InviteLink {
  const url = buildInviteUrl(payload.baseUrl, payload.token);
  const message = renderMessage(payload.template, {
    name: payload.name,
    url,
    ...payload.extras,
  });

  return { url, message, whatsappUrl: buildWhatsAppLink(payload.phone, message) };
}

/**
 * The default reminder wording, per audience and locale.
 *
 * Fixed rather than host-editable: a reminder is a short courtesy, and asking
 * the host to author a second template before they can send one would be a
 * form standing between them and a two-tap job. `{{eventDate}}` arrives
 * pre-formatted in the message's locale.
 */
export function reminderTemplate(
  audience: 'CONFIRMED' | 'PENDING',
  locale: 'ar' | 'en',
): string {
  if (locale === 'en') {
    return audience === 'CONFIRMED'
      ? 'A reminder, {{name}}: we look forward to seeing you at {{eventTitle}} on {{eventDate}}.\nPlease show the QR code in your invitation at the door:\n{{url}}'
      : 'A gentle reminder, {{name}}: you are invited to {{eventTitle}} on {{eventDate}}.\nPlease let us know if you can make it:\n{{url}}';
  }

  return audience === 'CONFIRMED'
    ? 'تذكير بموعد {{eventTitle}} 🌿\n{{name}}، نتشرّف بحضوركم {{eventDate}}.\nلا تنسون إظهار الباركود عند الدخول — تجدونه في دعوتكم:\n{{url}}'
    : '{{name}}، تذكير لطيف بدعوتكم لحضور {{eventTitle}} {{eventDate}}.\nنتشرّف بتأكيد حضوركم من الرابط:\n{{url}}';
}
