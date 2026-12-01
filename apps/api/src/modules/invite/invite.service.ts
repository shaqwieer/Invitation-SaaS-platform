import crypto from 'node:crypto';
import type { Event, Guest, Invitation, Template } from '@prisma/client';
import {
  canRespond,
  checkCompanions,
  buildInviteUrl,
  guestDisplayName,
  seatsFor,
  statusAfterOpen,
  statusForResponse,
  type PublicInvitation,
  type RespondInput,
} from '@da3wa/shared';
import { prisma } from '../../lib/prisma.js';
import { templatePreviewUrl } from '../../lib/templatePreview.js';
import { env } from '../../config/env.js';
import { signQrToken } from '../../lib/qr.js';
import { buildIcs } from '../../lib/ics.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../lib/errors.js';

/** Everything `resolveArtwork` needs of a template, plus the key the guest page reads. */
const TEMPLATE_SELECT = {
  id: true,
  key: true,
  previewImageUrl: true,
  previewImageMime: true,
  previewImageVersion: true,
} as const;

type LoadedTemplate = Pick<Template, keyof typeof TEMPLATE_SELECT>;

type LoadedInvitation = Invitation & {
  guest: Guest;
  event: Event & { template: LoadedTemplate | null };
};

/**
 * Which artwork the card is drawn with.
 *
 * Follows the host's stored choice rather than a precedence rule over whichever
 * fields happen to be populated. The rule this replaced — upload beats URL beats
 * template — was invisible: a host on a template who uploaded a file once to see
 * how it looked had silently switched their guests onto it, with nothing on
 * screen explaining why the template had stopped appearing.
 *
 * Uploaded bytes still win *within* a mode, and for a reason in both cases: on
 * TEMPLATE they are the operator's hand-tailored version of the chosen design,
 * and on CUSTOM_REQUEST they are the commissioned artwork itself. A custom
 * request with nothing delivered yet falls back to the plain coloured card, not
 * to a template the host never picked.
 */
/**
 * Only the fields the rule reads, so a caller that has no business loading a
 * three-megabyte `cardImageData` column can satisfy it with a narrow select.
 */
type ArtworkSource = Pick<
  Event,
  'id' | 'cardDesignMode' | 'customCardUrl' | 'cardImageMime' | 'cardImageVersion'
> & { template: LoadedTemplate | null };

function resolveArtwork(event: ArtworkSource): string | null {
  const uploaded = event.cardImageMime
    ? `/api/events/${event.id}/card?v=${event.cardImageVersion}`
    : null;

  switch (event.cardDesignMode) {
    case 'UPLOAD':
      return uploaded ?? event.customCardUrl ?? null;
    case 'CUSTOM_REQUEST':
      return uploaded;
    case 'TEMPLATE':
    default:
      // Through the shared rule, not the raw column: every template in the
      // gallery is an upload, and reading `previewImageUrl` alone showed a
      // guest nothing until the operator delivered the tailored card.
      return uploaded ?? (event.template ? templatePreviewUrl(event.template) : null);
  }
}

/**
 * Resolve a public token.
 *
 * The same NotFoundError for every failure — unknown token, deleted event,
 * deleted guest. This endpoint is unauthenticated and the token is the only
 * credential, so any distinguishable response turns it into an oracle for
 * probing which tokens exist.
 */
async function load(token: string): Promise<LoadedInvitation> {
  const invitation = await prisma.invitation.findUnique({
    where: { token },
    include: {
      guest: true,
      event: { include: { template: { select: TEMPLATE_SELECT } } },
    },
  });

  if (!invitation) throw new NotFoundError('Invitation not found', 'INVITE_NOT_FOUND');
  return invitation as LoadedInvitation;
}

/** IPs are kept only to spot abuse, so they are stored one-way, never raw. */
function hashIp(ip: string | undefined): string | null {
  if (!ip) return null;
  return crypto.createHmac('sha256', env().QR_HMAC_SECRET).update(ip).digest('hex').slice(0, 32);
}

function toPublic(invitation: LoadedInvitation): PublicInvitation {
  const { guest, event } = invitation;

  return {
    guest: {
      name: guest.name,
      companionsAllowed: guest.companionsAllowed,
      companionsConfirmed: guest.companionsConfirmed,
      status: guest.status,
    },
    event: {
      title: event.title,
      type: event.type,
      hostName: event.hostName,
      partnerName: event.partnerName,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt?.toISOString() ?? null,
      timezone: event.timezone,
      venueName: event.venueName,
      venueAddress: event.venueAddress,
      venueLat: event.venueLat,
      venueLng: event.venueLng,
      venueMapUrl: event.venueMapUrl,
      cardColor: event.cardColor,
      cardTitleFont: event.cardTitleFont,
      cardDesignMode: event.cardDesignMode,
      customCardUrl: event.customCardUrl,
      templateKey: event.template?.key ?? null,
      cardArtworkUrl: resolveArtwork(event),
      qrBackgroundUrl: event.qrBackgroundMime
        ? `/api/events/${event.id}/qr-background?v=${event.qrBackgroundVersion}`
        : null,
      rsvpDeadline: event.rsvpDeadline?.toISOString() ?? null,
      sectionMode: event.sectionMode,
    },
    invitation: {
      displayCode: invitation.displayCode,
      respondedAt: invitation.respondedAt?.toISOString() ?? null,
    },
    canRespond: canRespond({
      status: guest.status,
      rsvpDeadline: event.rsvpDeadline,
      eventStatus: event.status,
    }),
  };
}

/**
 * The picture on this invitation, resolved from a token — and nothing else.
 *
 * Exists so WhatsApp can draw a link preview: the host taps `wa.me/…`, their
 * phone fetches the invite page, reads `og:image`, and shows the card above the
 * link they are about to send. That is the whole feature — «تظهر صورة كرت
 * الدعوة وتحتها رابط الدعوة» — and it needs a URL that names the artwork
 * without a session and without the event id, which nobody holding an invite
 * link has.
 *
 * Deliberately *not* `viewInvitation`: that stamps `openedAt` and advances the
 * guest to OPENED. A preview is drawn on the sender's device before the message
 * is even sent, so reusing the read path would mark every invitation "seen" by
 * the host's own phone and empty the one column that tells them who has
 * actually looked.
 *
 * The bytes are fetched in a second query rather than selected up front,
 * because most events resolve to a catalogue preview and would otherwise pay
 * for a megabyte column nobody reads.
 */
export type InviteArtwork =
  | { kind: 'bytes'; data: Uint8Array; mime: string }
  | { kind: 'url'; url: string };

export async function cardArtworkFor(token: string): Promise<InviteArtwork | null> {
  const invitation = await prisma.invitation.findUnique({
    where: { token },
    select: {
      event: {
        select: {
          id: true,
          cardDesignMode: true,
          customCardUrl: true,
          cardImageMime: true,
          cardImageVersion: true,
          template: { select: TEMPLATE_SELECT },
        },
      },
    },
  });

  // The same silence as `load`: an unknown token and an artworkless event are
  // both "no picture here", so this cannot be used to probe which tokens exist.
  if (!invitation) return null;

  const { event } = invitation;
  const artwork = resolveArtwork(event);
  if (!artwork) return null;

  if (!artwork.startsWith(`/api/events/${event.id}/card`)) return { kind: 'url', url: artwork };

  const stored = await prisma.event.findUnique({
    where: { id: event.id },
    select: { cardImageData: true, cardImageMime: true },
  });

  if (!stored?.cardImageData || !stored.cardImageMime) return null;
  return { kind: 'bytes', data: stored.cardImageData, mime: stored.cardImageMime };
}

/**
 * Read an invitation, recording that the guest opened it.
 *
 * The open is a side effect of a GET, which is normally a smell — but it is the
 * only moment we can observe, and the host's dashboard distinguishes "sent" from
 * "seen but unanswered". It is idempotent: openedAt is written once, and the
 * status only advances from the two pre-answer states.
 */
export async function viewInvitation(token: string): Promise<PublicInvitation> {
  const invitation = await load(token);
  const nextStatus = statusAfterOpen(invitation.guest.status);

  if (!invitation.openedAt || nextStatus !== invitation.guest.status) {
    await prisma.$transaction([
      prisma.invitation.updateMany({
        where: { id: invitation.id, openedAt: null },
        data: { openedAt: new Date() },
      }),
      prisma.guest.updateMany({
        where: { id: invitation.guest.id, status: { in: ['NOT_SENT', 'SENT'] } },
        data: { status: nextStatus },
      }),
    ]);

    invitation.guest.status = nextStatus;
    invitation.openedAt ??= new Date();
  }

  return toPublic(invitation);
}

export interface RespondResult {
  invitation: PublicInvitation;
  /** Present only once the guest is confirmed. */
  qrToken: string | null;
  seats: number | null;
}

/**
 * Record an answer.
 *
 * One transaction covering the response row, the guest projection and the
 * invitation timestamps — a confirmed guest with no RsvpResponse, or a status
 * that disagrees with the latest response, is a state the reports cannot make
 * sense of.
 */
export async function respond(
  token: string,
  input: RespondInput,
  meta: { ip?: string | undefined; userAgent?: string | undefined },
): Promise<RespondResult> {
  const invitation = await load(token);
  const { guest, event } = invitation;

  const allowed = canRespond({
    status: guest.status,
    rsvpDeadline: event.rsvpDeadline,
    eventStatus: event.status,
  });

  if (!allowed.allowed) {
    throw new ConflictError(allowed.messageEn ?? 'Cannot respond', `RSVP_${allowed.reason}`, {
      reason: allowed.reason,
      messageAr: allowed.messageAr,
      messageEn: allowed.messageEn,
    });
  }

  if (input.attending) {
    const companions = checkCompanions(input.companions, guest.companionsAllowed);
    if (!companions.allowed) {
      throw new BadRequestError(
        companions.messageEn ?? 'Too many companions',
        'RSVP_TOO_MANY_COMPANIONS',
        { allowed: guest.companionsAllowed, messageAr: companions.messageAr },
      );
    }
  }

  const status = statusForResponse(input.attending);
  const now = new Date();

  /*
   * A delegated slot learns its guest's name here.
   *
   * Only when there isn't one: the link may have been forwarded on, and a
   * second holder must not be able to rewrite the name the first one gave —
   * the door greets people by this, and the report counts them by it.
   */
  const claimedName = guest.name === null && input.name ? input.name : null;

  await prisma.$transaction([
    prisma.rsvpResponse.create({
      data: {
        guestId: guest.id,
        eventId: event.id,
        attending: input.attending,
        companions: input.companions,
        respondedAt: now,
        ipHash: hashIp(meta.ip),
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      },
    }),
    prisma.guest.update({
      where: { id: guest.id },
      data: {
        status,
        companionsConfirmed: input.companions,
        ...(claimedName ? { name: claimedName } : {}),
      },
    }),
    prisma.invitation.update({
      where: { id: invitation.id },
      data: {
        respondedAt: now,
        /*
         * Stamped on each confirmation, cleared on a decline.
         *
         * This is a record of when the code was minted — NOT a validity gate.
         * An older QR still verifies: the signature covers
         * (eventId, invitationId, issuedAt) and nothing compares issuedAt back
         * to this column.
         *
         * That is deliberate. The payload carries no seat count and no status,
         * so the scanner must read both live from the database anyway — which
         * means a guest who confirms for four, screenshots, then drops to two is
         * admitted for two, using the screenshot. Rejecting the stale image
         * instead would show "invalid" at the door for a guest who is genuinely
         * confirmed, which is worse for everyone standing behind them.
         *
         * Phase 4's scanner therefore treats a valid signature as proof of
         * origin only, and takes seats and status from the row.
         */
        qrIssuedAt: input.attending ? now : null,
      },
    }),
  ]);

  invitation.guest.status = status;
  invitation.guest.companionsConfirmed = input.companions;
  if (claimedName) invitation.guest.name = claimedName;
  invitation.respondedAt = now;

  return {
    invitation: toPublic(invitation),
    qrToken: input.attending
      ? signQrToken({ eventId: event.id, invitationId: invitation.id, issuedAt: now })
      : null,
    seats: input.attending ? seatsFor(input.companions) : null,
  };
}

/**
 * Mint the QR for a confirmed guest.
 *
 * Regenerated on demand rather than stored: it is a pure function of
 * (eventId, invitationId, issuedAt) and the server secret, so there is nothing
 * to keep in sync — and rotating QR_HMAC_SECRET invalidates every outstanding
 * code by construction.
 */
export async function qrTokenFor(
  token: string,
): Promise<{ qrToken: string; seats: number; guestName: string; displayCode: string }> {
  const invitation = await load(token);

  if (invitation.guest.status !== 'CONFIRMED' && invitation.guest.status !== 'ATTENDED') {
    throw new ConflictError('Guest has not confirmed', 'RSVP_NOT_CONFIRMED');
  }

  return {
    qrToken: signQrToken({
      eventId: invitation.eventId,
      invitationId: invitation.id,
      issuedAt: invitation.qrIssuedAt ?? invitation.respondedAt ?? new Date(),
    }),
    seats: seatsFor(invitation.guest.companionsConfirmed),
    guestName: guestDisplayName(invitation.guest.name),
    displayCode: invitation.displayCode,
  };
}

/**
 * «أضف تذكيرًا» — the event as a calendar file, with its reminders set.
 *
 * Open to any holder of the token, answered or not: a guest still deciding is
 * exactly who benefits from a reminder, and the file says nothing the
 * invitation page does not already show them.
 */
export async function calendarFor(token: string): Promise<string> {
  const { id, event } = await load(token);
  const url = buildInviteUrl(env().PUBLIC_WEB_URL, token);

  return buildIcs({
    uid: `${id}@${new URL(env().PUBLIC_WEB_URL).host}`,
    title: event.title,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    location: [event.venueName, event.venueAddress].filter(Boolean).join('، ') || null,
    url,
  });
}
