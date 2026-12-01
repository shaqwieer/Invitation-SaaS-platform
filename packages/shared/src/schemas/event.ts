import { z } from 'zod';
import { nameField, passwordField } from './common.js';

export const eventTypeSchema = z.enum([
  'WEDDING',
  'ENGAGEMENT',
  'GRADUATION',
  'CORPORATE',
  'OTHER',
]);
export const eventStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED']);
export const sectionModeSchema = z.enum(['SINGLE', 'SPLIT']);
export const cardDesignModeSchema = z.enum(['TEMPLATE', 'CUSTOM_REQUEST', 'UPLOAD']);

const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'اللون يجب أن يكون بصيغة #RRGGBB');

/**
 * A pasted link. The message is Arabic because it reaches the host verbatim —
 * zod's own «Invalid url» is what used to sit behind «تعذّر إنشاء المناسبة».
 */
const urlField = z
  .string()
  .url('الرابط غير صالح — الصقه كما هو من خرائط قوقل')
  .max(500, 'الرابط طويل جدًا');

/** Shared by create and update so the two can never drift apart. */
const eventCore = {
  title: z.string().trim().min(2, 'اسم المناسبة قصير جدًا').max(160, 'اسم المناسبة طويل جدًا'),
  type: eventTypeSchema.default('WEDDING'),
  sectionMode: sectionModeSchema.default('SINGLE'),

  startsAt: z.coerce.date({ errorMap: () => ({ message: 'موعد البدء غير صالح' }) }),
  endsAt: z.coerce.date({ errorMap: () => ({ message: 'وقت الانتهاء غير صالح' }) }).nullish(),
  timezone: z.string().min(1).max(64).default('Asia/Riyadh'),

  hostName: nameField,
  partnerName: z
    .string()
    .trim()
    .min(2, 'الاسم الثاني قصير جدًا')
    .max(120, 'الاسم الثاني طويل جدًا')
    .nullish(),

  venueName: z.string().trim().max(160, 'اسم القاعة طويل جدًا').nullish(),
  venueAddress: z.string().trim().max(300, 'العنوان طويل جدًا').nullish(),
  venueLat: z.number().min(-90).max(90).nullish(),
  venueLng: z.number().min(-180).max(180).nullish(),
  venueMapUrl: urlField.nullish(),

  cardDesignMode: cardDesignModeSchema.default('TEMPLATE'),
  templateId: z.string().min(1).nullish(),
  /*
   * No `packageId` here, on purpose. A package is what payment buys: it is set
   * by settlement (or by an operator comping an event from the admin panel),
   * never by the host. Accepting it on create/update let any host attach the
   * largest package to their own event without paying for it.
   */
  cardColor: hexColour.default('#0E5A45'),
  cardTitleFont: z.enum(['amiri', 'plex-arabic']).default('amiri'),
  customCardUrl: urlField.nullish(),
  /** Free text: the names, wording and details the host wants on the card. */
  cardDetails: z.string().trim().max(2000, 'النص طويل جدًا').nullish(),

  rsvpDeadline: z.coerce.date({ errorMap: () => ({ message: 'التاريخ غير صالح' }) }).nullish(),
  defaultCompanionsAllowed: z
    .number({ invalid_type_error: 'عدد المرافقين يجب أن يكون رقمًا' })
    .int('عدد المرافقين يجب أن يكون رقمًا صحيحًا')
    .min(0, 'عدد المرافقين لا يكون سالبًا')
    .max(20, 'الحد الأقصى للمرافقين ٢٠ لكل ضيف')
    .default(0),

  whatsappTemplateAr: z.string().trim().min(1).max(1000).optional(),
  whatsappTemplateEn: z.string().trim().min(1).max(1000).optional(),
};

/**
 * An event whose RSVP deadline falls after it starts, or which ends before it
 * begins, is not a validation nicety — the invite page uses the deadline to
 * decide whether a guest may still change their answer.
 */
function checkDates(
  data: { startsAt?: Date; endsAt?: unknown; rsvpDeadline?: unknown },
  ctx: z.RefinementCtx,
): void {
  const { startsAt } = data;
  if (!startsAt) return;

  const endsAt = data.endsAt as Date | null | undefined;
  if (endsAt instanceof Date && endsAt.getTime() <= startsAt.getTime()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endsAt'],
      message: 'وقت الانتهاء يجب أن يكون بعد وقت البدء',
    });
  }

  const deadline = data.rsvpDeadline as Date | null | undefined;
  if (deadline instanceof Date && deadline.getTime() > startsAt.getTime()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['rsvpDeadline'],
      message: 'آخر موعد للرد يجب أن يكون قبل بداية المناسبة',
    });
  }
}

export const createEventSchema = z.object(eventCore).superRefine(checkDates);
export type CreateEventInput = z.infer<typeof createEventSchema>;

/**
 * Every field optional — the design's wizard saves a draft after each step, so
 * partial writes are the normal case rather than an edge one.
 */
export const updateEventSchema = z
  .object(eventCore)
  // .partial() wraps each field in ZodOptional, which short-circuits on
  // undefined — so an absent key means "leave unchanged" rather than "reset to
  // the create-time default".
  .partial()
  .extend({
    status: eventStatusSchema.optional(),
    /** Plaintext; hashed before storage. Null clears it and closes the scanner gate. */
    scannerPassword: passwordField.nullish(),
  })
  .superRefine(checkDates);

export type UpdateEventInput = z.infer<typeof updateEventSchema>;

export const eventIdParamSchema = z.object({ eventId: z.string().min(1) });
