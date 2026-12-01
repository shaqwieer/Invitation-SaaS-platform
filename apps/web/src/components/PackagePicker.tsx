'use client';

/**
 * The package cards a host pays from.
 *
 * Shared by the wizard's last step and the «أكمل الدفع» screen an unpaid event
 * shows, so the two can never price the same package differently. When the
 * event is on «تصميم خاص», the design's fixed price is printed on every card
 * beside the package — the host sees both amounts they are about to pay, not
 * one now and a surprise at checkout.
 */

import { formatMoney } from '@da3wa/shared';
import { PackagePrice } from './PackagePrice';
import { Button } from './ui';
import { displayNumber } from '@/lib/format';
import type { AppLocale } from '@/lib/i18n';

export interface PickerPackage {
  id: string;
  nameAr: string;
  nameEn: string;
  guestCap: number;
  priceHalalas: number;
  compareAtHalalas: number | null;
  scannerSeats: number;
  featuresAr: string[];
  featuresEn: string[];
  isHighlighted: boolean;
}

export function PackagePicker({
  packages,
  designPriceHalalas = 0,
  busy,
  onChoose,
  locale,
  t,
}: {
  packages: PickerPackage[];
  /** The custom design's fixed price, or 0 when no design is being bought. */
  designPriceHalalas?: number;
  busy: boolean;
  onChoose: (packageId: string) => void;
  locale: AppLocale;
  t: (key: string, params?: Record<string, string | number>) => string;
}) {
  const digits = locale === 'ar' ? 'arabic' : 'western';
  const money = (halalas: number) =>
    `${formatMoney(halalas, { digits })} ${t('checkout.currency')}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {packages.map((pkg) => (
          <div
            key={pkg.id}
            className={`flex flex-col gap-3 rounded-card border p-5 ${
              pkg.isHighlighted ? 'border-gold bg-gold-light/40' : 'border-line-soft'
            }`}
          >
            <span className="text-[15px] font-semibold">
              {locale === 'ar' ? pkg.nameAr : pkg.nameEn}
            </span>
            <PackagePrice
              priceHalalas={pkg.priceHalalas}
              compareAtHalalas={pkg.compareAtHalalas}
              locale={locale}
              currencyLabel={t('checkout.currency')}
              discountLabel={(percent) => t('land.discountOff', { percent })}
            />

            {designPriceHalalas > 0 && (
              <div className="flex flex-col gap-0.5 rounded-control bg-surface-muted px-3 py-2 text-[12.5px]">
                <span className="text-ink-muted">
                  {t('pay.plusDesign', { price: money(designPriceHalalas) })}
                </span>
                <span className="font-semibold">
                  {t('pay.subtotal', { price: money(pkg.priceHalalas + designPriceHalalas) })}
                </span>
              </div>
            )}

            <span className="text-[13px] text-ink-muted">
              {t('event.packageGuests', { count: displayNumber(pkg.guestCap, locale) })}
            </span>
            <ul className="flex flex-col gap-1.5">
              {(locale === 'ar' ? pkg.featuresAr : pkg.featuresEn).map((feature) => (
                <li key={feature} className="flex gap-2 text-[12.5px] text-ink-muted">
                  <span className="text-emerald-700">✓</span>
                  {feature}
                </li>
              ))}
            </ul>
            <Button className="mt-auto" disabled={busy} onClick={() => onChoose(pkg.id)}>
              {t('event.choosePackage')}
            </Button>
          </div>
        ))}
      </div>

      <span className="text-[12px] text-ink-faint">{t('pay.vatNote')}</span>
    </div>
  );
}
