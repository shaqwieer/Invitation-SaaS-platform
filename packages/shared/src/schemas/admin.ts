import { z } from 'zod';
import { eventStatusSchema, eventTypeSchema } from './event.js';
import { passwordField } from './common.js';
import { normalizePhone, toWhatsAppNumber } from '../phone.js';

/**
 * Operator-facing management.
 *
 * Deliberately narrow: an admin can change a user's role, disable an account,
 * grant an event extra headroom, and edit the catalogue. They cannot edit a
 * host's guests or answer on a guest's behalf — those are the host's data and
 * the guest's word, and no support ticket is worth a back door into either.
 */
export const updateUserSchema = z.object({
  role: z.enum(['HOST', 'ADMIN']).optional(),
  isActive: z.boolean().optional(),
  name: z.string().trim().min(2).max(120).optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/**
 * «استعادة كلمة المرور من الأدمن».
 *
 * OTP is the self-service path, but it needs an SMS provider and this platform
 * runs with none — so a host who forgets their password has exactly one way
 * back in: the operator sets a new one and tells them. The admin types it
 * (rather than the server generating one) so it can be read out over a phone
 * call in whatever form the host will remember.
 */
export const resetUserPasswordSchema = z.object({
  password: passwordField,
});
export type ResetUserPasswordInput = z.infer<typeof resetUserPasswordSchema>;

export const adminUpdateEventSchema = z.object({
  status: eventStatusSchema.optional(),
  /** Support granting headroom without changing what the host bought. */
  guestCapOverride: z.number().int().min(0).max(10_000).nullable().optional(),
  packageId: z.string().min(1).nullable().optional(),
});
export type AdminUpdateEventInput = z.infer<typeof adminUpdateEventSchema>;

const catalogueName = z.string().trim().min(2).max(120);

export const upsertPackageSchema = z.object({
  key: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'المعرّف يقبل الحروف اللاتينية الصغيرة والأرقام والشرطة فقط'),
  nameAr: catalogueName,
  nameEn: catalogueName,
  guestCap: z.number().int().min(1).max(10_000),
  /** Integer halalas, like every amount in the system. */
  priceHalalas: z.number().int().min(0).max(10_000_000),
  /**
   * The struck-through «was» price. Null = not on offer.
   *
   * Not validated as greater than `priceHalalas`: an operator mid-edit who has
   * typed the new price but not yet the old one would be blocked from saving,
   * and the render already ignores a compare-at that is not strictly higher.
   * Presentation-only, so a bad value costs a badge rather than money.
   */
  compareAtHalalas: z.number().int().min(0).max(10_000_000).nullish(),
  scannerSeats: z.number().int().min(1).max(20).default(1),
  featuresAr: z.array(z.string().trim().max(160)).max(12).default([]),
  featuresEn: z.array(z.string().trim().max(160)).max(12).default([]),
  isHighlighted: z.boolean().default(false),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});
export type UpsertPackageInput = z.infer<typeof upsertPackageSchema>;

export const upsertTemplateSchema = z.object({
  key: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'المعرّف يقبل الحروف اللاتينية الصغيرة والأرقام والشرطة فقط'),
  nameAr: catalogueName,
  nameEn: catalogueName,
  category: eventTypeSchema.default('WEDDING'),
  previewImageUrl: z.string().url().max(500).nullish(),
  priceHalalas: z.number().int().min(0).max(10_000_000).default(0),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});
export type UpsertTemplateInput = z.infer<typeof upsertTemplateSchema>;

export const adminListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminListQuery = z.infer<typeof adminListQuerySchema>;

export interface PlatformStats {
  users: number;
  events: number;
  guests: number;
  paidOrders: number;
  revenueHalalas: number;
}

/**
 * Operator-editable branding.
 *
 * `logoMark` is capped at two characters because it is a single glyph drawn in
 * a fixed square — a word would overflow it rather than shrink to fit, and the
 * failure would only show up on the live site.
 */
export const updateSettingsSchema = z.object({
  brandNameAr: z.string().trim().min(1).max(60),
  brandNameEn: z.string().trim().min(1).max(60),
  taglineAr: z.string().trim().max(240),
  taglineEn: z.string().trim().max(240),
  logoMark: z.string().trim().min(1).max(2),
  /**
   * Halalas. The "from" price a custom design is advertised at, and what the
   * operator's quote form starts from — the agreed figure still lands on the
   * request row.
   */
  customDesignPriceHalalas: z.number().int().min(0).max(10_000_000).default(19_900),
  /*
   * The footer's contact lines. Optional so a client that does not send them
   * leaves them alone; an empty string clears one, and is stored as null so the
   * footer has a single test for "not set".
   */
  contactWhatsapp: z
    .preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .max(40)
        .refine((value) => normalizePhone(value).ok, 'Not a mobile number')
        .nullable(),
    )
    .optional(),
  contactInstagram: z
    .preprocess(
      (value) => (typeof value === 'string' ? toInstagramHandle(value) || null : value),
      z
        .string()
        .regex(/^[A-Za-z0-9._]{1,30}$/, 'Not an Instagram handle')
        .nullable(),
    )
    .optional(),
  contactEmail: z
    .preprocess(blankToNull, z.string().trim().toLowerCase().email().max(254).nullable())
    .optional(),
});
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

function blankToNull(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? null : value;
}

/**
 * The bare handle from whatever the operator pasted.
 *
 * A link copied out of the Instagram app carries a tracking query
 * (`?igsh=…`, `?avpt=…`) that identifies whoever shared it, so the profile URL
 * is rebuilt from the handle rather than stored as given.
 */
export function toInstagramHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/^@/, '');
}

/** The wa.me link for a stored contact number, or null if it no longer parses. */
export function contactWhatsAppLink(stored: string): string | null {
  const phone = normalizePhone(stored);
  return phone.ok ? `https://wa.me/${toWhatsAppNumber(phone.e164)}` : null;
}

/**
 * The three published documents.
 *
 * A fixed list rather than an operator-created one. These are the documents a
 * paid service is expected to have, they are linked from the footer and the
 * checkout by name, and letting an admin invent a fourth slug would mean a link
 * in the payment flow that can point at nothing.
 */
export const LEGAL_SLUGS = ['terms', 'privacy', 'refund'] as const;
export const legalSlugSchema = z.enum(LEGAL_SLUGS);
export type LegalSlug = (typeof LEGAL_SLUGS)[number];

export function isLegalSlug(value: string): value is LegalSlug {
  return (LEGAL_SLUGS as readonly string[]).includes(value);
}

/**
 * Editing a legal document.
 *
 * The body cap is generous on purpose — a privacy policy that satisfies the
 * PDPL runs long, and a limit that truncates one is a limit that publishes a
 * half-policy. The floor of 1 is what stops a stray save blanking the page.
 */
export const updateLegalDocumentSchema = z.object({
  titleAr: z.string().trim().min(2).max(120),
  titleEn: z.string().trim().min(2).max(120),
  bodyAr: z.string().trim().min(1).max(40_000),
  /** English may be left empty; the public page falls back to the Arabic. */
  bodyEn: z.string().trim().max(40_000),
  isPublished: z.boolean().default(true),
});
export type UpdateLegalDocumentInput = z.infer<typeof updateLegalDocumentSchema>;

/** A document as the admin panel sees it — including unpublished drafts. */
export interface AdminLegalDocument extends UpdateLegalDocumentInput {
  slug: LegalSlug;
  sortOrder: number;
  updatedAt: string;
}

/** A document as a visitor sees it. Only ever a published one. */
export interface PublicLegalDocument {
  slug: LegalSlug;
  title: string;
  body: string;
  /** ISO 8601, rendered as «آخر تحديث» at the foot of the page. */
  updatedAt: string;
}

/** The footer's list: enough to render a link, without shipping three bodies. */
export interface LegalDocumentLink {
  slug: LegalSlug;
  title: string;
}

/** What the public branding endpoint returns. Never includes the logo bytes. */
export interface PublicBranding {
  brandNameAr: string;
  brandNameEn: string;
  taglineAr: string;
  taglineEn: string;
  logoMark: string;
  /** Null when no image is uploaded and the mark should be drawn instead. */
  logoUrl: string | null;
  /** Advertised "from" price for a custom design, in halalas. */
  customDesignPriceHalalas: number;
  /** As the operator typed it. Null hides the line in the footer. */
  contactWhatsapp: string | null;
  /** The bare handle — no URL, no «@». */
  contactInstagram: string | null;
  contactEmail: string | null;
}
