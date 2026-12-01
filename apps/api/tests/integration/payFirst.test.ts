/**
 * The December 2026 round of operator requests, end to end.
 *
 *   1. «ادفع أولًا» — an unpaid event hands out no guest link, by any route, and
 *      a host cannot attach a package to their own event without paying.
 *   2. «تصميم خاص» at a fixed price — opened with the price stamped on it,
 *      billed beside the package, withdrawn if the host walks away before
 *      paying, and payable on its own once the event already is.
 *   3. «استعادة كلمة المرور» — the operator sets a new password and the old
 *      sessions die with the old password.
 *   4. «تذكير بالمناسبة» — reminder links per audience, and a calendar file with
 *      alarms for the guest.
 *   5. «خلفية الباركود» — uploaded, served publicly, and named on the invitation.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Event as EventRow, Guest } from '@prisma/client';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/lib/prisma.js';
import { isInternalRequest } from '../../src/middleware/rateLimit.js';
import {
  attachPackage,
  createEvent,
  createGuest,
  createUser,
  loginAs,
  resetDb,
  type Session,
} from '../helpers/factories.js';

let app: Express;
let host: Session;
let admin: Session;
let event: EventRow;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const DESIGN_PRICE = 6_900;

beforeAll(() => {
  app = createApp({
    rateLimits: {
      auth: { windowMs: 60_000, limit: 500 },
      inviteLookup: { windowMs: 60_000, limit: 500 },
    },
  });
});

beforeEach(async () => {
  await resetDb();

  const hostUser = await createUser({ name: 'أم عمر' });
  const adminUser = await createUser({ name: 'مشغّل', role: 'ADMIN' });
  host = await loginAs(app, hostUser);
  admin = await loginAs(app, adminUser);
  event = await createEvent(hostUser.id);

  await prisma.platformSettings.upsert({
    where: { id: 'singleton' },
    update: { customDesignPriceHalalas: DESIGN_PRICE },
    create: { id: 'singleton', customDesignPriceHalalas: DESIGN_PRICE },
  });
});

async function seedPackage(key = 'basic', priceHalalas = 12_400) {
  return prisma.package.create({
    data: { key, nameAr: 'الأساسية', nameEn: 'Basic', guestCap: 250, priceHalalas },
  });
}

async function issueInvitation(
  guest: Guest,
  token = `tok${Math.random().toString(36).slice(2, 11)}`,
) {
  await prisma.invitation.create({
    data: {
      guestId: guest.id,
      eventId: guest.eventId,
      token,
      displayCode: `${Math.floor(1000 + Math.random() * 8999)}-11`,
      sentAt: new Date(),
    },
  });
  return token;
}

const futureStart = () => new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString();

describe('pay first', () => {
  it('refuses to send, preview or batch for an unpaid event, saying why in Arabic', async () => {
    const guest = await createGuest(event.id);

    const send = await request(app)
      .post(`/api/events/${event.id}/guests/${guest.id}/send`)
      .set(...host.auth())
      .send({})
      .expect(402);
    expect(send.body.error.code).toBe('PAYMENT_REQUIRED');
    expect(send.body.error.details.messageAr).toContain('الدفع');

    await request(app)
      .post(`/api/events/${event.id}/guests/bulk-send`)
      .set(...host.auth())
      .send({ onlyUnsent: true })
      .expect(402);

    await request(app)
      .get(`/api/events/${event.id}/guests/${guest.id}/link`)
      .set(...host.auth())
      .expect(402);

    await request(app)
      .post(`/api/events/${event.id}/batches`)
      .set(...host.auth())
      .send({
        label: 'ضيوف أم العروس',
        delegateName: 'أم العروس',
        delegatePhone: '0551234567',
        count: 3,
      })
      .expect(402);

    // Nothing was minted on the way to being refused.
    expect(await prisma.invitation.count({ where: { eventId: event.id } })).toBe(0);
  });

  it('still lets the host build the guest list before paying', async () => {
    await request(app)
      .post(`/api/events/${event.id}/guests`)
      .set(...host.auth())
      .send({ name: 'فيصل', phone: '0551112233' })
      .expect(201);
  });

  it('sends once the event is paid for', async () => {
    const guest = await createGuest(event.id);
    await attachPackage(event.id, 100);

    await request(app)
      .post(`/api/events/${event.id}/guests/${guest.id}/send`)
      .set(...host.auth())
      .send({})
      .expect(200);
  });

  it('counts an operator-granted cap as paid', async () => {
    const guest = await createGuest(event.id);
    await prisma.event.update({ where: { id: event.id }, data: { guestCapOverride: 50 } });

    await request(app)
      .post(`/api/events/${event.id}/guests/${guest.id}/send`)
      .set(...host.auth())
      .send({})
      .expect(200);
  });

  it('ignores a package the host tries to attach themselves', async () => {
    const pkg = await seedPackage();

    const created = await request(app)
      .post('/api/events')
      .set(...host.auth())
      .send({ title: 'زفاف', hostName: 'أم عمر', startsAt: futureStart(), packageId: pkg.id })
      .expect(201);
    expect(created.body.event.packageId).toBeNull();

    const patched = await request(app)
      .patch(`/api/events/${event.id}`)
      .set(...host.auth())
      .send({ packageId: pkg.id })
      .expect(200);
    expect(patched.body.event.packageId).toBeNull();
  });

  it('lets an operator activate an event by attaching a package', async () => {
    const pkg = await seedPackage();
    const guest = await createGuest(event.id);

    await request(app)
      .patch(`/api/admin/events/${event.id}`)
      .set(...admin.auth())
      .send({ packageId: pkg.id })
      .expect(200);

    await request(app)
      .post(`/api/events/${event.id}/guests/${guest.id}/send`)
      .set(...host.auth())
      .send({})
      .expect(200);
  });
});

describe('event validation messages', () => {
  it('names the end-before-start problem in Arabic', async () => {
    const startsAt = futureStart();
    const res = await request(app)
      .post('/api/events')
      .set(...host.auth())
      .send({
        title: 'زفاف',
        hostName: 'أم عمر',
        startsAt,
        endsAt: new Date(Date.now()).toISOString(),
      })
      .expect(422);

    expect(res.body.error.details.fieldErrors.endsAt[0]).toContain('وقت الانتهاء');
  });

  it('says the companions limit in Arabic, not zod’s English', async () => {
    const res = await request(app)
      .post('/api/events')
      .set(...host.auth())
      .send({
        title: 'زفاف',
        hostName: 'أم عمر',
        startsAt: futureStart(),
        defaultCompanionsAllowed: 50,
      })
      .expect(422);

    expect(res.body.error.details.fieldErrors.defaultCompanionsAllowed[0]).toContain('٢٠');
  });
});

describe('custom design at a fixed price', () => {
  async function createCustomEvent() {
    const res = await request(app)
      .post('/api/events')
      .set(...host.auth())
      .send({
        title: 'زفاف بتصميم خاص',
        hostName: 'أم عمر',
        startsAt: futureStart(),
        cardDesignMode: 'CUSTOM_REQUEST',
        cardDetails: 'أخضر وذهبي، بخط الثلث',
      })
      .expect(201);
    return res.body.event.id as string;
  }

  it('opens the job at creation, priced and carrying the brief', async () => {
    const eventId = await createCustomEvent();

    const job = await prisma.customDesignRequest.findFirstOrThrow({
      where: { eventId, kind: 'CUSTOM' },
    });
    expect(job.status).toBe('REQUESTED');
    expect(job.priceHalalas).toBe(DESIGN_PRICE);
    expect(job.notes).toContain('بخط الثلث');
  });

  it('bills the design beside the package on one order', async () => {
    const eventId = await createCustomEvent();
    const pkg = await seedPackage();

    const order = await request(app)
      .post('/api/orders')
      .set(...host.auth())
      .send({ eventId, packageId: pkg.id })
      .expect(201);

    const keys = order.body.order.lineItems.map((item: { key: string }) => item.key);
    expect(keys.some((key: string) => key.startsWith('package:'))).toBe(true);
    expect(keys.some((key: string) => key.startsWith('custom-design:'))).toBe(true);
    expect(order.body.order.subtotalHalalas).toBe(12_400 + DESIGN_PRICE);
  });

  it('prices a request opened from the card page too', async () => {
    const res = await request(app)
      .post(`/api/events/${event.id}/design-request`)
      .set(...host.auth())
      .send({ notes: 'بسيط' })
      .expect(201);
    expect(res.body.request.priceHalalas).toBe(DESIGN_PRICE);
  });

  it('withdraws the unpaid job, and its charge, when the host moves off custom', async () => {
    const eventId = await createCustomEvent();
    const pkg = await seedPackage();

    await request(app)
      .patch(`/api/events/${eventId}`)
      .set(...host.auth())
      .send({ cardDesignMode: 'UPLOAD' })
      .expect(200);

    const job = await prisma.customDesignRequest.findFirstOrThrow({
      where: { eventId, kind: 'CUSTOM' },
    });
    expect(job.status).toBe('CANCELLED');

    const order = await request(app)
      .post('/api/orders')
      .set(...host.auth())
      .send({ eventId, packageId: pkg.id })
      .expect(201);
    expect(order.body.order.subtotalHalalas).toBe(12_400);
  });

  it('sells the design alone to an event whose package is already paid', async () => {
    const pkg = await seedPackage();

    // Paid for the package first, on the template route.
    const first = await request(app)
      .post('/api/orders')
      .set(...host.auth())
      .send({ eventId: event.id, packageId: pkg.id })
      .expect(201);
    await request(app)
      .post(`/api/orders/${first.body.order.id}/pay`)
      .set(...host.auth())
      .send({ method: 'MADA' })
      .expect(200);

    // Then asked for a custom design from the card page.
    await request(app)
      .post(`/api/events/${event.id}/design-request`)
      .set(...host.auth())
      .send({ notes: 'غيّرت رأيي' })
      .expect(201);

    const designOnly = await request(app)
      .post('/api/orders')
      .set(...host.auth())
      .send({ eventId: event.id, packageId: pkg.id })
      .expect(201);

    const keys = designOnly.body.order.lineItems.map((item: { key: string }) => item.key);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^custom-design:/);
    expect(designOnly.body.order.subtotalHalalas).toBe(DESIGN_PRICE);
  });

  it('bills only the design on an event the operator activated by hand', async () => {
    const pkg = await seedPackage();

    // Activated from the admin panel — a package, but no order behind it.
    await request(app)
      .patch(`/api/admin/events/${event.id}`)
      .set(...admin.auth())
      .send({ packageId: pkg.id })
      .expect(200);

    await request(app)
      .post(`/api/events/${event.id}/design-request`)
      .set(...host.auth())
      .send({ notes: 'تصميم بعد التفعيل' })
      .expect(201);

    const order = await request(app)
      .post('/api/orders')
      .set(...host.auth())
      .send({ eventId: event.id, packageId: pkg.id })
      .expect(201);

    expect(order.body.order.subtotalHalalas).toBe(DESIGN_PRICE);
  });

  it('will not let the host cancel a design they already paid for', async () => {
    const created = await request(app)
      .post(`/api/events/${event.id}/design-request`)
      .set(...host.auth())
      .send({})
      .expect(201);
    await prisma.customDesignRequest.update({
      where: { id: created.body.request.id },
      data: { billedAt: new Date() },
    });

    const res = await request(app)
      .post(`/api/events/${event.id}/design-request/${created.body.request.id}/cancel`)
      .set(...host.auth())
      .expect(409);
    expect(res.body.error.code).toBe('DESIGN_REQUEST_BILLED');
  });
});

describe('admin password reset', () => {
  it('sets a new password and signs the account out everywhere', async () => {
    const target = await createUser({ name: 'ام عمر', password: 'OldPassword1' });
    const before = await loginAs(app, target);

    await request(app)
      .post(`/api/admin/users/${target.id}/password`)
      .set(...admin.auth())
      .send({ password: 'NewPassword9' })
      .expect(204);

    // The old password is dead, the new one works.
    await request(app)
      .post('/api/auth/login')
      .send({ phone: target.phone, password: 'OldPassword1' })
      .expect(401);
    await request(app)
      .post('/api/auth/login')
      .send({ phone: target.phone, password: 'NewPassword9' })
      .expect(200);

    // The session that existed before the reset cannot be refreshed.
    expect(
      await prisma.refreshToken.count({
        where: { userId: target.id, revokedAt: null, createdAt: { lte: new Date() } },
      }),
    ).toBe(1); // only the login just above
    const stale = before.cookies.find((cookie) => cookie.startsWith('da3wa_rt='));
    await request(app).post('/api/auth/refresh').set('Cookie', stale!.split(';')[0]!).expect(401);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'admin.user_password_reset' },
    });
    expect(audit?.targetId).toBe(target.id);
    expect(JSON.stringify(audit)).not.toContain('NewPassword9');
  });

  it('refuses a short password, a host caller, and the admin’s own account', async () => {
    const target = await createUser();

    await request(app)
      .post(`/api/admin/users/${target.id}/password`)
      .set(...admin.auth())
      .send({ password: 'short' })
      .expect(422);

    await request(app)
      .post(`/api/admin/users/${target.id}/password`)
      .set(...host.auth())
      .send({ password: 'NewPassword9' })
      .expect(403);

    const self = await request(app)
      .post(`/api/admin/users/${admin.user.id}/password`)
      .set(...admin.auth())
      .send({ password: 'NewPassword9' })
      .expect(400);
    expect(self.body.error.code).toBe('ADMIN_SELF_RESET');
  });
});

describe('event reminders', () => {
  it('builds a reminder per confirmed guest, and counts it', async () => {
    await attachPackage(event.id, 100);
    const confirmed = await createGuest(event.id, { name: 'فيصل', status: 'CONFIRMED' });
    const pending = await createGuest(event.id, { name: 'سلمان', status: 'SENT' });
    await createGuest(event.id, { name: 'لم يُرسل', status: 'NOT_SENT' });
    await issueInvitation(confirmed);
    await issueInvitation(pending);

    const res = await request(app)
      .post(`/api/events/${event.id}/guests/remind`)
      .set(...host.auth())
      .send({ audience: 'CONFIRMED' })
      .expect(200);

    expect(res.body.links).toHaveLength(1);
    expect(res.body.links[0].guestName).toBe('فيصل');
    const message = decodeURIComponent(res.body.links[0].whatsappUrl.split('text=')[1]);
    expect(message).toContain('تذكير');
    expect(message).toContain(event.title);
    expect(message).toContain('الباركود');

    const invitation = await prisma.invitation.findUniqueOrThrow({
      where: { guestId: confirmed.id },
    });
    expect(invitation.remindersSent).toBe(1);
    expect(invitation.lastReminderAt).not.toBeNull();

    const nudge = await request(app)
      .post(`/api/events/${event.id}/guests/remind`)
      .set(...host.auth())
      .send({ audience: 'PENDING' })
      .expect(200);
    expect(nudge.body.links.map((link: { guestName: string }) => link.guestName)).toEqual([
      'سلمان',
    ]);
  });

  it('is gated on payment like every other send', async () => {
    await request(app)
      .post(`/api/events/${event.id}/guests/remind`)
      .set(...host.auth())
      .send({ audience: 'CONFIRMED' })
      .expect(402);
  });

  it('serves the event as a calendar file with two alarms', async () => {
    const guest = await createGuest(event.id);
    const token = await issueInvitation(guest);

    const res = await request(app).get(`/api/invite/${token}/event.ics`).expect(200);

    expect(res.headers['content-type']).toContain('text/calendar');
    const body = res.text;
    expect(body).toContain('BEGIN:VEVENT');
    expect(body).toContain('TRIGGER:-P1D');
    expect(body).toContain('TRIGGER:-PT3H');
    expect(body).toContain('DTSTART:20261120T173000Z');
    // Every line ends CRLF and none runs past 75 octets.
    for (const line of body.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
  });
});

describe('QR background', () => {
  it('is uploaded by the host, served publicly, and named on the invitation', async () => {
    const guest = await createGuest(event.id);
    const token = await issueInvitation(guest);

    const upload = await request(app)
      .post(`/api/events/${event.id}/qr-background`)
      .set(...host.auth())
      .attach('file', PNG, { filename: 'bg.png', contentType: 'image/png' })
      .expect(200);
    expect(upload.body.event.hasQrBackground).toBe(true);
    // The bytes never ride along in JSON.
    expect(upload.body.event.qrBackgroundData).toBeUndefined();

    const served = await request(app).get(`/api/events/${event.id}/qr-background`).expect(200);
    expect(served.headers['content-type']).toBe('image/png');

    const invitation = await request(app).get(`/api/invite/${token}`).expect(200);
    expect(invitation.body.event.qrBackgroundUrl).toMatch(
      new RegExp(`^/api/events/${event.id}/qr-background\\?v=1$`),
    );

    await request(app)
      .delete(`/api/events/${event.id}/qr-background`)
      .set(...host.auth())
      .expect(200);
    await request(app).get(`/api/events/${event.id}/qr-background`).expect(404);
  });
});

describe('rate limiting the web container', () => {
  const req = (ip: string, forwarded?: string) => ({
    ip,
    get: (name: string) => (name.toLowerCase() === 'x-forwarded-for' ? forwarded : undefined),
  });

  it('exempts a server-side render from inside the compose network', () => {
    expect(isInternalRequest(req('::ffff:172.18.0.2'))).toBe(true);
    expect(isInternalRequest(req('127.0.0.1'))).toBe(true);
  });

  it('never exempts a visitor, or anything nginx forwarded', () => {
    expect(isInternalRequest(req('5.109.79.164'))).toBe(false);
    expect(isInternalRequest(req('172.18.0.1', '5.109.79.164'))).toBe(false);
    expect(isInternalRequest(req('::ffff:172.32.0.1'))).toBe(false);
  });
});
