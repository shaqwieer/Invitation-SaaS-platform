'use client';

import { useEffect, useState } from 'react';
import { guestDisplayName, type PublicInvitation } from '@da3wa/shared';
import { apiUrl, browserApiBase } from '@/lib/api';
import { cardTitleInk } from '@/lib/cardColour';
import { direction, translator, type AppLocale } from '@/lib/i18n';
import { displayNumber, formatEventDate, mapsUrl } from '@/lib/format';

/**
 * The three guest-facing states from §07–09, in one component.
 *
 * A client component because the whole screen is one short interaction — pick a
 * companion count, answer, see the QR — and bouncing to the server between
 * those steps inside WhatsApp's in-app browser is exactly where a guest gives
 * up. The *data* is still server-fetched and passed in, so the first paint is
 * complete and correct with no JavaScript.
 */
export function InviteScreen({
  invitation,
  locale,
  token,
  brandName,
  demo = false,
}: {
  invitation: PublicInvitation;
  locale: AppLocale;
  token: string;
  /**
   * The operator's brand, printed in the header above the invitation.
   *
   * A prop rather than a context read: this screen renders outside the app shell
   * that provides BrandContext, and it is the guest-facing page — so the name is
   * resolved once on the server and handed down, not fetched again on a phone.
   *
   * Optional so the landing page's sample can render without a branding fetch;
   * the fallback is the shipped Arabic name.
   */
  brandName?: string;
  /**
   * Sample mode for the landing page's «شاهد نموذج دعوة».
   *
   * The same component, so what a prospect is shown is literally the guest
   * screen rather than a mock that drifts from it — but nothing is written:
   * there is no guest and no event behind this invitation, and answering only
   * moves local state.
   */
  demo?: boolean;
}) {
  const [state, setState] = useState(invitation);
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Lets a guest reopen the form to change an answer they already gave. */
  const [editing, setEditing] = useState(false);
  /**
   * «زر للعودة لصورة الدعوة» — a confirmed guest looking at the card again.
   *
   * Once a guest confirmed, the QR replaced the invitation for good: the card
   * the host paid a designer for, the names, the venue, all gone behind a door
   * pass, with no way back short of re-answering. This shows the card again,
   * read-only, with the way back to the QR at the bottom.
   */
  const [viewingCard, setViewingCard] = useState(false);

  const t = translator(locale);
  const { guest, event } = state;
  const dir = direction(locale);

  const [companions, setCompanions] = useState(guest.companionsConfirmed);
  /**
   * Who is answering, on an invitation that never said.
   *
   * A delegated slot («ضيوف أم العروس») may reach its guest unnamed, because the
   * person distributing it was forwarding fifty links and not filling in fifty
   * forms. Asking here is the last chance to get a name onto the door list —
   * and it is the guest's own, which is better than a guess.
   */
  const [name, setName] = useState('');
  const needsName = guest.name === null;
  const date = formatEventDate(event.startsAt, event.timezone, locale);
  const hosts = [event.hostName, event.partnerName]
    .filter(Boolean)
    .join(locale === 'ar' ? ' و' : ' & ');

  const answered = guest.status === 'CONFIRMED' || guest.status === 'DECLINED';
  const showForm = !answered || editing;

  async function submit(attending: boolean) {
    setPending(true);
    setError(null);

    if (demo) {
      setState((prev) => ({
        ...prev,
        guest: {
          ...prev.guest,
          status: attending ? 'CONFIRMED' : 'DECLINED',
          companionsConfirmed: attending ? companions : 0,
        },
      }));
      setEditing(false);
      setPending(false);
      return;
    }

    try {
      const res = await fetch(`${browserApiBase()}/api/invite/${token}/respond`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          attending,
          companions: attending ? companions : 0,
          // Only ever sent for a slot that has no name; the server ignores it
          // otherwise, so a forwarded link cannot rename its owner.
          ...(needsName && name.trim() ? { name: name.trim() } : {}),
        }),
      });

      const body = await res.json();

      if (!res.ok) {
        // The API carries an Arabic message for exactly this surface.
        setError(body?.error?.details?.messageAr ?? body?.error?.message ?? t('invite.errorTitle'));
        return;
      }

      setState(body.invitation);
      setQrToken(body.qrToken);
      setEditing(false);
      setViewingCard(false);
    } catch {
      setError(t('invite.errorTitle'));
    } finally {
      setPending(false);
    }
  }

  const seats = companions + 1;
  const maps = mapsUrl(event);
  const blocked = !state.canRespond.allowed && !answered;
  const reviewingCard = viewingCard && guest.status === 'CONFIRMED' && !editing;

  return (
    <main dir={dir} lang={locale} className="flex min-h-screen flex-col bg-[#FAF8F3]">
      {demo && (
        <a
          href={`/${locale}`}
          className="block bg-gold px-4 py-2 text-center text-[12.5px] font-medium text-[#2A1F08]"
        >
          {t('demo.banner')}
        </a>
      )}

      <header className="flex items-center justify-between border-b border-[#E2DFD6] bg-line-soft px-4 py-2.5">
        <span className="w-6" />
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-[12.5px] font-medium text-[#3D4741]">
            {brandName ?? 'يا هلا'}
          </span>
          <span className="text-[10.5px] text-[#9AA49E]">
            {demo ? t('demo.subtitle') : t('invite.personalInvitation')}
          </span>
        </div>
        <a
          href={`?lang=${locale === 'ar' ? 'en' : 'ar'}`}
          className="font-latin text-[11px] text-ink-light underline"
        >
          {locale === 'ar' ? 'EN' : 'ع'}
        </a>
      </header>

      {guest.status === 'CONFIRMED' && !editing && !viewingCard ? (
        <ConfirmedState
          state={state}
          qrToken={qrToken}
          qrSrc={`${browserApiBase()}/api/invite/${demo ? 'demo' : token}/qr.png`}
          calendarIcs={demo ? null : `${browserApiBase()}/api/invite/${token}/event.ics`}
          locale={locale}
          date={date}
          maps={maps}
          onEdit={() => setEditing(true)}
          onViewCard={() => setViewingCard(true)}
        />
      ) : guest.status === 'DECLINED' && !editing ? (
        <DeclinedState locale={locale} onReconsider={() => setEditing(true)} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 pb-2 pt-4">
            <InvitationCard
              locale={locale}
              hosts={hosts}
              title={event.title}
              guestName={guestDisplayName(guest.name, locale)}
              cardColor={event.cardColor}
              cardTitleFont={event.cardTitleFont}
              // Server-resolved: upload → pasted URL → template preview.
              artworkUrl={apiUrl(event.cardArtworkUrl)}
            />

            <section className="overflow-hidden rounded-[18px] border border-line-soft bg-surface">
              <Row label={t('invite.date')}>
                <div className="flex flex-col items-end gap-0.5">
                  <span className="text-[14.5px] font-medium">
                    {date.weekday} {date.gregorian}
                  </span>
                  <span className="text-xs text-gold">{date.hijri}</span>
                </div>
              </Row>
              <Row label={t('invite.time')}>
                <span className="text-[14.5px] font-medium">{date.time}</span>
              </Row>
              {(event.venueName || maps) && (
                <Row label={t('invite.venue')} align="start" last>
                  <div className="flex flex-col items-end gap-2.5">
                    <span className="text-end text-[14.5px] font-medium leading-relaxed">
                      {event.venueName}
                      {event.venueAddress && (
                        <>
                          <br />
                          <span className="text-[13px] font-normal text-ink-light">
                            {event.venueAddress}
                          </span>
                        </>
                      )}
                    </span>
                    {maps && (
                      <a
                        href={maps}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="inline-flex items-center gap-2 rounded-[11px] bg-emerald-100 px-4 py-2.5 text-[13.5px] font-semibold text-status-confirmedFg"
                      >
                        <span className="h-[7px] w-[7px] rounded-full bg-emerald-700" />
                        {t('invite.openInMaps')}
                      </a>
                    )}
                  </div>
                </Row>
              )}
            </section>

            {/* Above the companion picker, because it is the first thing to
                establish: who is this. The invitation reached them without a
                name because whoever forwarded it was sending fifty, not
                filling in fifty forms. */}
            {showForm && needsName && (
              <section className="flex flex-col gap-2 rounded-[18px] border border-line-soft bg-surface p-3.5">
                <label htmlFor="guest-name" className="text-[15px] font-medium">
                  {t('invite.yourName')}
                </label>
                <input
                  id="guest-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={120}
                  placeholder={t('invite.yourNamePlaceholder')}
                  className="rounded-[14px] border-[1.5px] border-line-strong bg-surface px-4 py-3 text-[15px] outline-none focus:border-emerald-700"
                />
                <span className="text-[12.5px] leading-relaxed text-ink-faint">
                  {t('invite.yourNameHint')}
                </span>
              </section>
            )}

            {showForm && guest.companionsAllowed > 0 && (
              <section className="flex flex-col gap-2.5 rounded-[18px] border border-line-soft bg-surface p-3.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[15px] font-medium">{t('invite.companionsQuestion')}</span>
                  <span className="text-xs text-ink-faint">
                    {t('invite.companionsMax', {
                      count: displayNumber(guest.companionsAllowed, locale),
                    })}
                  </span>
                </div>

                {/* The count is chosen *before* the confirm button: in Gulf
                    families the real answer is "how many", and deferring it to a
                    second screen loses accuracy. */}
                <div className="flex gap-2.5">
                  {Array.from({ length: guest.companionsAllowed + 1 }, (_, n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setCompanions(n)}
                      aria-pressed={companions === n}
                      className={`h-[50px] flex-1 rounded-[14px] border-[1.5px] text-[19px] font-semibold transition-colors ${
                        companions === n
                          ? 'border-emerald-700 bg-emerald-700 text-surface-sand'
                          : 'border-line-strong bg-surface text-ink-muted'
                      }`}
                    >
                      {displayNumber(n, locale)}
                    </button>
                  ))}
                </div>

                <span className="text-[13px] leading-relaxed text-ink-muted">
                  {t('invite.seatsNote', { seats: displayNumber(seats, locale) })}
                </span>
              </section>
            )}
          </div>

          {/* Pinned to the bottom: the page opens inside WhatsApp's browser,
              where the scroll affordance is barely visible. */}
          <div className="flex flex-col gap-2.5 border-t border-line-soft bg-[#FAF8F3] px-5 pb-5 pt-3">
            {error && (
              <p className="rounded-xl bg-status-declinedBg px-4 py-2.5 text-center text-[13px] text-status-declinedFg">
                {error}
              </p>
            )}

            {reviewingCard ? (
              <>
                <button
                  type="button"
                  onClick={() => setViewingCard(false)}
                  className="h-[54px] rounded-[15px] bg-emerald-700 text-[17px] font-semibold text-[#F7F5EF] shadow-[0_12px_24px_-16px_rgba(9,49,39,.9)]"
                >
                  {t('invite.backToQr')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewingCard(false);
                    setEditing(true);
                  }}
                  className="h-12 rounded-[15px] border border-line-strong bg-surface text-base font-medium text-ink-muted"
                >
                  {t('invite.editResponse')}
                </button>
              </>
            ) : blocked ? (
              <p className="rounded-xl bg-surface-sand px-4 py-3 text-center text-[13.5px] text-ink-muted">
                {locale === 'ar' ? state.canRespond.messageAr : state.canRespond.messageEn}
              </p>
            ) : (
              <>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => submit(true)}
                  className="h-[54px] rounded-[15px] bg-emerald-700 text-[17px] font-semibold text-[#F7F5EF] shadow-[0_12px_24px_-16px_rgba(9,49,39,.9)] disabled:opacity-60"
                >
                  {pending ? t('invite.submitting') : t('invite.accept')}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => submit(false)}
                  className="h-12 rounded-[15px] border border-line-strong bg-surface text-base font-medium text-ink-muted disabled:opacity-60"
                >
                  {t('invite.decline')}
                </button>
              </>
            )}

            {!reviewingCard && (
              <span className="text-center text-xs leading-relaxed text-ink-faint">
                {t('invite.changeableNote')}
              </span>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

function Row({
  label,
  children,
  align = 'center',
  last = false,
}: {
  label: string;
  children: React.ReactNode;
  align?: 'center' | 'start';
  last?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3 px-4 py-3 ${
        align === 'start' ? 'items-start' : 'items-center'
      } ${last ? '' : 'border-b border-[#F2F0EA]'}`}
    >
      <span className="text-[13.5px] text-ink-light">{label}</span>
      {children}
    </div>
  );
}

/**
 * The card the guest actually receives.
 *
 * Everything the host chose in the card editor is honoured here — colour, title
 * font and artwork. It previously read only `cardColor`, so a host could pick a
 * font, a template and upload a design, see all three in the editor's preview,
 * and have the guest receive none of them.
 *
 * The artwork is a picture *above* the words, not a backdrop behind them. Hosts
 * pay a designer for a composition — names, dates, ornament, often the whole
 * invitation already set in type — and cropping it to a text panel's aspect and
 * dimming it under a scrim destroyed exactly what they bought. So it is shown
 * whole (`object-contain`, its own aspect) and the message reads underneath it
 * on paper, where it needs no scrim to stay legible.
 *
 * The height cap matters: a tall portrait design that fills the viewport would
 * push the message and the RSVP buttons below a fold that is barely visible
 * inside WhatsApp's in-app browser.
 */
function InvitationCard({
  locale,
  hosts,
  title,
  guestName,
  cardColor,
  cardTitleFont,
  artworkUrl,
}: {
  locale: AppLocale;
  hosts: string;
  title: string;
  guestName: string;
  cardColor: string;
  cardTitleFont: string;
  artworkUrl: string | null;
}) {
  const t = translator(locale);
  // Amiri is reserved for the occasion's name — never for UI chrome.
  const titleFont = cardTitleFont === 'plex-arabic' ? 'font-sans' : 'font-serif';

  return (
    <section className="flex flex-none flex-col overflow-hidden rounded-[22px] border border-[#EDE8DA] bg-surface shadow-[0_14px_34px_-26px_rgba(23,33,29,.7)]">
      {artworkUrl && (
        <div className="flex justify-center" style={{ backgroundColor: cardColor }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- host-supplied
              artwork, either from our own API or a URL they pasted. */}
          <img
            src={artworkUrl}
            alt=""
            className="max-h-[52vh] w-full object-contain"
          />
        </div>
      )}

      <div className="flex flex-col items-center gap-2.5 px-5 py-3.5">
        <span className="text-[11.5px] text-ink-faint">{t('invite.bismillah')}</span>
        <div className="h-px w-12 bg-[#D9CFAE]" />
        <span className="text-center text-[13.5px] leading-loose text-ink-muted">
          {t('invite.hostsInvite', { hosts })}
        </span>
        <span
          className={`text-center ${titleFont} text-[32px] leading-tight`}
          style={{ color: cardTitleInk(cardColor) }}
        >
          {title}
        </span>
        <div className="flex w-full flex-col items-center gap-1.5 border-t border-dashed border-[#E6E2D6] pt-2.5">
          <span className="text-xs text-ink-faint">{t('invite.personalFor')}</span>
          <span className="text-[19px] font-semibold leading-snug">{guestName}</span>
        </div>
      </div>
    </section>
  );
}

function ConfirmedState({
  state,
  qrToken,
  qrSrc,
  calendarIcs,
  locale,
  date,
  maps,
  onEdit,
  onViewCard,
}: {
  state: PublicInvitation;
  qrToken: string | null;
  /** Already resolved by the caller — the sample invitation has its own. */
  qrSrc: string;
  /** The event as an .ics with alarms; null for the sample, which has no event. */
  calendarIcs: string | null;
  locale: AppLocale;
  date: ReturnType<typeof formatEventDate>;
  maps: string | null;
  onEdit: () => void;
  onViewCard: () => void;
}) {
  const t = translator(locale);
  const { guest, event, invitation } = state;
  const seats = guest.companionsConfirmed + 1;
  const background = apiUrl(event.qrBackgroundUrl);
  const [saving, setSaving] = useState(false);

  /*
   * «أضف تذكيرًا» — the phone's own calendar, with the alarms already set.
   *
   * Apple devices open an .ics straight into Calendar with both reminders
   * attached. Android's Google Calendar does not import a downloaded .ics, so
   * everyone else keeps the Google link, whose event picks up the guest's own
   * default notifications. Decided after mount: the server cannot see the
   * device, and guessing there would hydrate one link and click another.
   */
  const [calendarHref, setCalendarHref] = useState(() => calendarUrl(event));
  useEffect(() => {
    if (calendarIcs && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)) {
      setCalendarHref(calendarIcs);
    }
  }, [calendarIcs]);

  /**
   * «حفظ كصورة» with the host's backdrop, composed on the phone.
   *
   * The plain PNG is the API's; a decorated one is drawn here instead of on
   * the server so the API needs no image library. If anything refuses — an
   * image that will not load, a browser that will not hand over the canvas —
   * the plain QR still downloads, because a guest leaving with no pass is worse
   * than a guest leaving with an undecorated one.
   */
  const saveImage = async () => {
    if (!background) return;
    setSaving(true);
    try {
      const blob = await composePass({
        background,
        qr: qrSrc,
        name: guestDisplayName(guest.name, locale),
        caption: t('invite.seatsAndCode', {
          seats: displayNumber(seats, locale),
          code: invitation.displayCode,
        }),
        rtl: locale === 'ar',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `invitation-${invitation.displayCode}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      window.location.href = qrSrc;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F4F9F6]">
      <div className="flex flex-1 flex-col items-center gap-4 overflow-y-auto px-5 pb-3 pt-6">
        <div className="flex flex-col items-center gap-2.5">
          <div className="flex h-[58px] w-[58px] items-center justify-center rounded-full bg-emerald-700 text-[28px] font-light text-[#F7F5EF]">
            ✓
          </div>
          <span className="text-[21px] font-semibold text-status-confirmedFg">
            {t('invite.confirmedTitle')}
          </span>
          <span className="text-center text-[13.5px] leading-relaxed text-ink-muted">
            {guest.companionsConfirmed > 0 &&
              `${t('invite.confirmedWithCompanions', {
                count: displayNumber(guest.companionsConfirmed, locale),
              })} · `}
            {t('invite.confirmedSubtitle', {
              weekday: date.weekday,
              date: date.gregorian,
              time: date.time,
            })}
          </span>
        </div>

        {/* The host's backdrop frames the pass; the QR itself always sits on
            its own white tile, quiet zone intact, so the door scanner reads
            dark-on-white whatever picture the host chose. */}
        <div
          className={`w-full rounded-[22px] shadow-[0_14px_34px_-26px_rgba(23,33,29,.6)] ${
            background ? 'bg-cover bg-center p-6' : ''
          }`}
          style={background ? { backgroundImage: `url("${background}")` } : undefined}
        >
          <div className="flex w-full flex-col items-center gap-3.5 rounded-[22px] border border-[#E3EDE8] bg-surface p-5">
            <span className="text-xs text-ink-light">{t('invite.showAtDoor')}</span>

            {/* Rendered by the API so the signed payload never has to be assembled
                in the browser. */}
            <img
              src={qrSrc}
              alt=""
              width={186}
              height={186}
              className="rounded-[14px] border border-line-soft bg-white p-2.5"
            />

            <div className="flex flex-col items-center gap-1">
              <span className="text-base font-semibold">{guestDisplayName(guest.name, locale)}</span>
              <span className="text-xs text-ink-light">
                {t('invite.seatsAndCode', {
                  seats: displayNumber(seats, locale),
                  code: invitation.displayCode,
                })}
              </span>
            </div>
            {qrToken && <span className="sr-only">{qrToken}</span>}
          </div>
        </div>

        <button
          type="button"
          onClick={onViewCard}
          className="flex h-[50px] w-full items-center justify-center gap-2 rounded-[13px] bg-emerald-700 text-[14.5px] font-semibold text-[#F7F5EF]"
        >
          <span aria-hidden>{locale === 'ar' ? '→' : '←'}</span>
          {t('invite.backToCard')}
        </button>

        <div className="flex w-full gap-2.5">
          {background ? (
            <button
              type="button"
              onClick={() => void saveImage()}
              disabled={saving}
              className="flex h-[50px] flex-1 items-center justify-center rounded-[13px] border border-[#CFD6D0] bg-surface text-[14.5px] font-medium disabled:opacity-60"
            >
              {t('invite.saveImage')}
            </button>
          ) : (
            <a
              href={qrSrc}
              download
              className="flex h-[50px] flex-1 items-center justify-center rounded-[13px] border border-[#CFD6D0] bg-surface text-[14.5px] font-medium"
            >
              {t('invite.saveImage')}
            </a>
          )}
          <a
            href={calendarHref}
            target="_blank"
            rel="noreferrer noopener"
            className="flex h-[50px] flex-1 items-center justify-center rounded-[13px] border border-[#CFD6D0] bg-surface text-[14.5px] font-medium"
          >
            {t('invite.addReminder')}
          </a>
        </div>

        {maps && (
          <div className="flex w-full items-center justify-between rounded-2xl border border-line-soft bg-surface px-4.5 py-3.5">
            <span className="text-sm text-[#3D4741]">{event.venueName}</span>
            <a
              href={maps}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[13.5px] font-semibold text-emerald-700"
            >
              {t('invite.directions')}
            </a>
          </div>
        )}
      </div>

      <div className="border-t border-[#E3EDE8] px-5 py-4 text-center">
        <button
          type="button"
          onClick={onEdit}
          className="text-sm font-medium text-ink-muted underline"
        >
          {t('invite.editResponse')}
        </button>
      </div>
    </div>
  );
}

function DeclinedState({ locale, onReconsider }: { locale: AppLocale; onReconsider: () => void }) {
  const t = translator(locale);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 bg-[#FAF8F3] px-8 text-center">
      <div className="flex h-[58px] w-[58px] items-center justify-center rounded-full bg-surface-sand text-[26px] font-light text-ink-light">
        ♡
      </div>
      <span className="text-[21px] font-semibold">{t('invite.declinedTitle')}</span>
      <p className="max-w-[280px] text-body text-ink-muted">{t('invite.declinedBody')}</p>

      {/* The door back stays open, without nagging. */}
      <div className="flex w-full flex-col items-center gap-1.5 rounded-2xl border border-line-soft bg-surface px-4 py-4">
        <span className="text-[13px] text-ink-light">{t('invite.changedMind')}</span>
        <button
          type="button"
          onClick={onReconsider}
          className="text-[14.5px] font-semibold text-emerald-700"
        >
          {t('invite.canAttendAfterAll')}
        </button>
      </div>
    </div>
  );
}

/** Google Calendar template link — no extra dependency, works everywhere. */
function calendarUrl(event: PublicInvitation['event']): string {
  const stamp = (value: string) => new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const end =
    event.endsAt ?? new Date(new Date(event.startsAt).getTime() + 3 * 3600_000).toISOString();

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${stamp(event.startsAt)}/${stamp(end)}`,
    location: [event.venueName, event.venueAddress].filter(Boolean).join(', '),
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // Same origin in production (nginx serves /api); in development the API
    // answers with CORS headers, and without this the canvas would be tainted.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${src}`));
    image.src = src;
  });
}

/**
 * The door pass as one picture: backdrop, white panel, QR, name, code.
 *
 * 1080×1350 — the 4:5 a phone gallery shows without cropping. The QR is drawn
 * at a whole multiple of nothing in particular but large (560px) on solid white
 * with a margin, which is what a door scanner needs and all it needs.
 */
async function composePass(input: {
  background: string;
  qr: string;
  name: string;
  caption: string;
  rtl: boolean;
}): Promise<Blob> {
  const [backdrop, qr] = await Promise.all([loadImage(input.background), loadImage(input.qr)]);

  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');

  // Cover: fill the frame, crop the overflow, keep the aspect.
  const scale = Math.max(width / backdrop.width, height / backdrop.height);
  const drawW = backdrop.width * scale;
  const drawH = backdrop.height * scale;
  ctx.drawImage(backdrop, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);

  const panelW = 720;
  const panelH = 860;
  const panelX = (width - panelW) / 2;
  const panelY = (height - panelH) / 2;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  // roundRect is Safari 16+; an older iPhone gets square corners, not no pass.
  if (typeof ctx.roundRect === 'function') ctx.roundRect(panelX, panelY, panelW, panelH, 44);
  else ctx.rect(panelX, panelY, panelW, panelH);
  ctx.fill();

  const qrSize = 560;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qr, (width - qrSize) / 2, panelY + 60, qrSize, qrSize);

  ctx.direction = input.rtl ? 'rtl' : 'ltr';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#17211D';
  ctx.font = '600 48px "IBM Plex Sans Arabic", system-ui, sans-serif';
  ctx.fillText(input.name, width / 2, panelY + 60 + qrSize + 90, panelW - 80);
  ctx.fillStyle = '#6B7770';
  ctx.font = '400 32px "IBM Plex Sans Arabic", system-ui, sans-serif';
  ctx.fillText(input.caption, width / 2, panelY + 60 + qrSize + 150, panelW - 80);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no blob'))), 'image/png'),
  );
}
