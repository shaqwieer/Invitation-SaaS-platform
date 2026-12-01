'use client';

/**
 * Event creation wizard (§04 of the design doc).
 *
 * The design's decision, kept: the card preview sits beside the form and reacts
 * to every field, so the host sees the invitation as their guests will see it
 * before they pay. Three steps rather than the design's four — guests come after
 * the event exists, so the wizard hands off to the guest list instead of trying
 * to collect people before there is anything to invite them to.
 */

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { formatMoney } from '@da3wa/shared';
import { useEvents } from '@/components/EventContext';
import { CardPreview } from '@/components/CardPreview';
import { PackagePicker, type PickerPackage } from '@/components/PackagePicker';
import {
  Button,
  Card,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
  Toast,
  type ToastMessage,
} from '@/components/ui';
import {
  CardColourField,
  CardFontField,
  DesignModeChooser,
  TemplateGallery,
  type DesignMode,
  type Template,
} from '@/components/CardDesign';
import { DEFAULT_LOCALE, isLocale, translator, type AppLocale } from '@/lib/i18n';
import {
  EVENT_TYPES,
  checkEventDetails,
  normaliseUrl,
  parseCount,
  toIso,
  toLocalInput,
} from '@/lib/eventForm';
import { apiErrorMessage, apiUrl } from '@/lib/api';
import { displayNumber } from '@/lib/format';

/** Default to a sensible future evening rather than an empty required field. */
function defaultStart(): string {
  const date = new Date();
  date.setMonth(date.getMonth() + 2);
  date.setHours(20, 30, 0, 0);
  return date.toISOString();
}

/** Fields whose only possible error is being empty — not worth saying until «التالي». */
const REQUIRED_FIELDS = { title: true, hostName: true } as const;

export default function NewEventPage() {
  const params = useParams<{ locale: string }>();
  const locale: AppLocale = isLocale(params.locale) ? params.locale : DEFAULT_LOCALE;
  const t = translator(locale);
  const n = (value: number) => displayNumber(value, locale);
  const router = useRouter();
  const { authFetch } = useAuth();
  const { reload, selectEvent } = useEvents();

  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [packages, setPackages] = useState<PickerPackage[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  /** «تصميم خاص»'s fixed price, from the same response as the package prices. */
  const [customDesignPrice, setCustomDesignPrice] = useState<number | null>(null);
  /** Set by a «التالي» that found problems, so required fields only nag after it. */
  const [showErrors, setShowErrors] = useState(false);

  const [title, setTitle] = useState('');
  const [type, setType] = useState('WEDDING');
  const [sectionMode, setSectionMode] = useState('SINGLE');
  const [startsAt, setStartsAt] = useState(defaultStart());
  const [endsAt, setEndsAt] = useState<string | null>(null);
  const [hostName, setHostName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  /*
   * The map link, collected here rather than only in event settings.
   *
   * Its absence from this step was the whole bug behind «لما اضغط على رابط
   * الخرائط مايظهر لي الموقع»: an event created in the wizard had no way to
   * carry one, so the invitation's maps button fell back to *searching* for the
   * venue name — and «القصر» matches a dozen halls in Jeddah alone. The host had
   * pasted a link; there was simply nowhere for it to go.
   */
  const [venueMapUrl, setVenueMapUrl] = useState('');
  const [cardColor, setCardColor] = useState('#0E5A45');
  const [cardTitleFont, setCardTitleFont] = useState('amiri');
  const [cardDesignMode, setCardDesignMode] = useState<DesignMode>('TEMPLATE');
  const [templateId, setTemplateId] = useState('');
  const [cardDetails, setCardDetails] = useState('');
  // Text, not a number input: an Arabic keyboard types «٢», which a number
  // input reports as empty and `Number()` as NaN.
  const [companionsText, setCompanionsText] = useState('0');
  const defaultCompanions = parseCount(companionsText);

  // One call feeds both steps — /api/catalogue has always returned the
  // templates alongside the packages; the wizard simply threw them away.
  useEffect(() => {
    void authFetch('/api/catalogue')
      .then((res) => (res.ok ? res.json() : { packages: [], templates: [] }))
      .then((body) => {
        setPackages(body.packages ?? []);
        setTemplates(body.templates ?? []);
        setCustomDesignPrice(
          typeof body.customDesignPriceHalalas === 'number' ? body.customDesignPriceHalalas : null,
        );
      })
      .catch(() => undefined);
  }, [authFetch]);

  // The preview answers «كيف ستبدو؟» for a template pick too, not just colour
  // and font. Nothing can be uploaded yet, so the catalogue artwork is the only
  // possible source here — the editor's fuller resolution comes later.
  const previewArtwork =
    cardDesignMode === 'TEMPLATE'
      ? apiUrl(templates.find((tpl) => tpl.id === templateId)?.previewImageUrl)
      : null;

  const errors = checkEventDetails({
    title,
    hostName,
    partnerName,
    startsAt,
    endsAt,
    venueMapUrl,
    defaultCompanions,
  });

  /**
   * A field's problem, once it is worth saying. Format errors show as soon as
   * there is something typed to be wrong; «required» waits for a «التالي», so
   * an empty form does not open covered in red.
   */
  const fieldError = (field: string): string | undefined => {
    const key = errors[field];
    if (!key) return undefined;
    if (field in REQUIRED_FIELDS && !showErrors) return undefined;
    return t(key);
  };

  const goToDesign = () => {
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      return;
    }
    setStep(2);
  };

  const designPrice = cardDesignMode === 'CUSTOM_REQUEST' ? (customDesignPrice ?? 0) : 0;
  const digits = locale === 'ar' ? 'arabic' : 'western';
  const customPriceLabel =
    customDesignPrice && customDesignPrice > 0
      ? `+${formatMoney(customDesignPrice, { digits })} ${t('checkout.currency')}`
      : null;

  /**
   * «قالب من الموقع» is the default, so leaving the step untouched would create
   * an event on the template route with no template — valid to the schema,
   * invisible to the operator, and a design nobody is working on. The other two
   * routes carry their own follow-up screen, so they need no pick here.
   *
   * An empty gallery is not the host's fault: with nothing to choose they may
   * pass, and `create` sends them to the card editor rather than the guest list.
   */
  const designReady = cardDesignMode !== 'TEMPLATE' || !!templateId || templates.length === 0;

  /**
   * Create the event, then the order, then checkout.
   *
   * There is no route through the wizard that skips paying: «تخطَّ الآن وادفع
   * لاحقًا» handed out the whole product for free. The event is still created
   * first and on its own, so a failed order or an abandoned checkout leaves the
   * host an event to come back to — whose pages ask for payment and nothing
   * else — rather than losing everything they typed.
   */
  const create = async (packageId: string) => {
    setBusy(true);
    try {
      const res = await authFetch('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          title,
          type,
          sectionMode,
          startsAt,
          endsAt,
          hostName,
          partnerName: partnerName || null,
          venueName: venueName || null,
          venueAddress: venueAddress || null,
          venueMapUrl: normaliseUrl(venueMapUrl),
          cardColor,
          cardTitleFont,
          cardDesignMode,
          // '' is not a valid id — the schema's `.min(1)` would reject it, so an
          // unmade choice has to travel as null.
          templateId: cardDesignMode === 'TEMPLATE' ? templateId || null : null,
          cardDetails: cardDetails.trim() || null,
          defaultCompanionsAllowed: defaultCompanions,
        }),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        // The reason, not just the fact. «تعذّر إنشاء المناسبة» alone sent one
        // host round the same failing submit six times in ten seconds.
        setToast({
          tone: 'error',
          text:
            res.status === 401
              ? t('auth.sessionExpired')
              : apiErrorMessage(body, t('event.createFailed')),
        });
        return;
      }

      const eventId: string = body.event.id;
      selectEvent(eventId);
      await reload();

      const order = await authFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ eventId, packageId }),
      });

      if (!order.ok) {
        // The event exists; only the order failed. Its pages now ask for payment
        // with the same package cards, so land there rather than on a dead
        // wizard step.
        setToast({ tone: 'error', text: t('common.genericError') });
        router.push(`/${locale}/events/${eventId}/guests`);
        return;
      }

      const orderBody = await order.json();
      router.push(`/${locale}/checkout/${orderBody.order.id}`);
    } finally {
      setBusy(false);
    }
  };

  const steps = [t('event.step1'), t('event.step2'), t('event.step3')];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t('event.wizardTitle')} />

      <ol className="flex flex-wrap gap-2">
        {steps.map((label, index) => {
          const number = index + 1;
          const state =
            number === step ? 'current' : number < step ? 'done' : 'upcoming';
          return (
            <li
              key={label}
              aria-current={state === 'current' ? 'step' : undefined}
              className={`flex items-center gap-2 rounded-chip px-3.5 py-2 text-[13px] ${
                state === 'current'
                  ? 'bg-emerald-700 font-medium text-[#F7F5EF]'
                  : state === 'done'
                    ? 'bg-emerald-100 text-status-confirmedFg'
                    : 'bg-surface text-ink-light'
              }`}
            >
              <span className="ltr-nums">{n(number)}</span>
              {label}
            </li>
          );
        })}
      </ol>

      <div className="grid gap-5 lg:grid-cols-[1.35fr_320px]">
        <Card className="flex flex-col gap-5 p-6">
          {step === 1 && (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="text-h3">{t('event.detailsTitle')}</h2>
                <p className="text-body text-ink-muted">{t('event.detailsBody')}</p>
              </div>

              <Field label={t('event.title')} required error={fieldError('title')}>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('event.type')}>
                  <Select value={type} onChange={(e) => setType(e.target.value)}>
                    {EVENT_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {t(`event.type.${value}`)}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label={t('event.sectionMode')}>
                  <Select
                    value={sectionMode}
                    onChange={(e) => setSectionMode(e.target.value)}
                  >
                    <option value="SINGLE">{t('event.sectionSingle')}</option>
                    <option value="SPLIT">{t('event.sectionSplit')}</option>
                  </Select>
                </Field>

                <Field label={t('event.startsAt')} required error={fieldError('startsAt')}>
                  <Input
                    type="datetime-local"
                    value={toLocalInput(startsAt)}
                    onChange={(e) => setStartsAt(toIso(e.target.value) ?? startsAt)}
                  />
                </Field>

                <Field
                  label={t('event.endsAt')}
                  hint={t('event.endsAtHint')}
                  error={fieldError('endsAt')}
                >
                  <div className="flex gap-2">
                    <Input
                      type="datetime-local"
                      value={toLocalInput(endsAt)}
                      min={toLocalInput(startsAt)}
                      onChange={(e) => setEndsAt(toIso(e.target.value))}
                    />
                    {/* An iPhone fills an empty date-time field with *now* the
                        moment it is tapped, and offers no way back to empty —
                        which is how most hosts ended up with an end before
                        the start. The field is optional; this makes it so. */}
                    {endsAt && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setEndsAt(null)}
                      >
                        {t('common.clear')}
                      </Button>
                    )}
                  </div>
                </Field>

                <Field label={t('event.hostName')} required error={fieldError('hostName')}>
                  <Input value={hostName} onChange={(e) => setHostName(e.target.value)} />
                </Field>

                <Field label={t('event.partnerName')} error={fieldError('partnerName')}>
                  <Input value={partnerName} onChange={(e) => setPartnerName(e.target.value)} />
                </Field>
              </div>

              <Field label={t('event.venueName')}>
                <Input value={venueName} onChange={(e) => setVenueName(e.target.value)} />
              </Field>

              <Field label={t('event.venueAddress')}>
                <Input value={venueAddress} onChange={(e) => setVenueAddress(e.target.value)} />
              </Field>

              <Field
                label={t('event.venueMapUrl')}
                hint={t('event.venueMapUrlHint')}
                error={fieldError('venueMapUrl')}
              >
                <Input
                  dir="ltr"
                  inputMode="url"
                  placeholder="https://maps.app.goo.gl/…"
                  value={venueMapUrl}
                  onChange={(e) => setVenueMapUrl(e.target.value)}
                />
              </Field>

              <Field
                label={t('event.defaultCompanions')}
                hint={t('event.defaultCompanionsHint')}
                error={fieldError('defaultCompanions')}
              >
                <Input
                  inputMode="numeric"
                  dir="ltr"
                  value={companionsText}
                  onChange={(e) => setCompanionsText(e.target.value)}
                />
              </Field>

              {showErrors && Object.keys(errors).length > 0 && (
                <p className="rounded-xl bg-status-declinedBg px-4 py-3 text-[13.5px] text-status-declinedFg">
                  {t('event.fixBeforeNext')}
                </p>
              )}

              <div className="flex justify-end">
                <Button onClick={goToDesign}>{t('common.next')}</Button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="text-h3">{t('card.chooseTitle')}</h2>
                <p className="text-body text-ink-muted">{t('card.chooseSubtitle')}</p>
              </div>

              <DesignModeChooser
                mode={cardDesignMode}
                onChange={setCardDesignMode}
                customPriceLabel={customPriceLabel}
                t={t}
              />

              {cardDesignMode === 'TEMPLATE' ? (
                <TemplateGallery
                  templates={templates}
                  templateId={templateId}
                  onPick={setTemplateId}
                  details={cardDetails}
                  onDetails={setCardDetails}
                  bare
                  locale={locale}
                  t={t}
                />
              ) : cardDesignMode === 'CUSTOM_REQUEST' ? (
                /* The brief is asked for here, before payment, because the
                   design is part of what is being paid for — it becomes the
                   job's notes the moment the event exists. */
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-col gap-1">
                    <span className="text-[13.5px] font-medium text-[#3D4741]">
                      {t('design.briefTitle')}
                    </span>
                    <span className="text-[12.5px] leading-relaxed text-ink-light">
                      {t('design.briefHint')}
                    </span>
                  </div>
                  <Textarea
                    value={cardDetails}
                    onChange={(e) => setCardDetails(e.target.value)}
                    placeholder={t('design.briefPlaceholder')}
                    maxLength={2000}
                  />
                  {customPriceLabel && (
                    <p className="rounded-control bg-gold-light/60 px-3.5 py-3 text-[12.5px] leading-relaxed text-[#6E5420]">
                      {t('design.fixedPriceNote', {
                        price: `${formatMoney(customDesignPrice ?? 0, { digits })} ${t('checkout.currency')}`,
                      })}
                    </p>
                  )}
                </div>
              ) : (
                <p className="rounded-control bg-surface-muted px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-muted">
                  {t(`event.designAfterCreate.${cardDesignMode}`)}
                </p>
              )}

              <div className="border-t border-line-soft pt-5">
                <CardColourField
                  colour={cardColor}
                  onChange={setCardColor}
                  hint={t('card.colourNote')}
                  t={t}
                />
              </div>

              <CardFontField font={cardTitleFont} onChange={setCardTitleFont} t={t} />

              <div className="flex justify-between">
                <Button variant="secondary" onClick={() => setStep(1)}>
                  {t('common.back')}
                </Button>
                <Button disabled={!designReady} onClick={() => setStep(3)}>
                  {t('common.next')}
                </Button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="flex flex-col gap-1">
                <h2 className="text-h3">{t('event.packageTitle')}</h2>
                <p className="text-body text-ink-muted">{t('event.packageBody')}</p>
              </div>

              <PackagePicker
                packages={packages}
                designPriceHalalas={designPrice}
                busy={busy}
                onChoose={(id) => void create(id)}
                locale={locale}
                t={t}
              />

              <div className="flex flex-wrap justify-between gap-2.5">
                <Button variant="secondary" onClick={() => setStep(2)}>
                  {t('common.back')}
                </Button>
              </div>
            </>
          )}
        </Card>

        <CardPreview
          title={title}
          hostName={hostName}
          partnerName={partnerName}
          venueName={venueName}
          startsAt={startsAt}
          timezone="Asia/Riyadh"
          cardColor={cardColor}
          cardTitleFont={cardTitleFont}
          artworkUrl={previewArtwork}
          locale={locale}
          t={t}
        />
      </div>

      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}
