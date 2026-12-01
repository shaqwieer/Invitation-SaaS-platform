'use client';

/**
 * «ادفع أولًا» — what an unpaid event shows instead of its working pages.
 *
 * «تخطَّ الآن وادفع لاحقًا» let a host create an event and then use all of it —
 * guests, sending, the card, the door — without ever paying. The button is
 * gone, the API refuses to hand out a guest link for an unpaid event, and this
 * is the screen in between: the event still exists, its details are still
 * editable, and the one thing on offer is finishing the purchase.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { apiErrorMessage } from '@/lib/api';
import type { AppLocale } from '@/lib/i18n';
import type { HostEvent } from './EventContext';
import { PackagePicker, type PickerPackage } from './PackagePicker';
import { Card, LinkButton, Spinner, Toast, type ToastMessage } from './ui';

interface PendingOrder {
  id: string;
  status: string;
  event: { id: string } | null;
}

export function EventPaywall({
  event,
  locale,
  t,
}: {
  event: HostEvent;
  locale: AppLocale;
  t: (key: string, params?: Record<string, string | number>) => string;
}) {
  const router = useRouter();
  const { authFetch } = useAuth();

  const [packages, setPackages] = useState<PickerPackage[] | null>(null);
  const [designPrice, setDesignPrice] = useState(0);
  const [pending, setPending] = useState<PendingOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const [catalogue, design, orders] = await Promise.all([
        authFetch('/api/catalogue').then((res) => (res.ok ? res.json() : null)),
        // The design charge is shown only while there is one to pay: a custom
        // job that is open and not yet billed.
        event.cardDesignMode === 'CUSTOM_REQUEST'
          ? authFetch(`/api/events/${event.id}/design-request`).then((res) =>
              res.ok ? res.json() : null,
            )
          : Promise.resolve(null),
        authFetch('/api/orders').then((res) => (res.ok ? res.json() : null)),
      ]);
      if (cancelled) return;

      setPackages(catalogue?.packages ?? []);

      const custom = design?.custom;
      const owed =
        custom && custom.status !== 'CANCELLED' && !custom.billedAt
          ? (custom.priceHalalas ?? catalogue?.customDesignPriceHalalas ?? 0)
          : 0;
      setDesignPrice(owed);

      setPending(
        ((orders?.orders ?? []) as PendingOrder[]).find(
          (order) => order.status === 'PENDING' && order.event?.id === event.id,
        ) ?? null,
      );
    })().catch(() => setPackages([]));

    return () => {
      cancelled = true;
    };
  }, [authFetch, event.id, event.cardDesignMode]);

  const choose = async (packageId: string) => {
    setBusy(true);
    try {
      const res = await authFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ eventId: event.id, packageId }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setToast({ tone: 'error', text: apiErrorMessage(body, t('common.genericError')) });
        return;
      }
      router.push(`/${locale}/checkout/${body.order.id}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-4 p-6">
        <div className="flex flex-col gap-1.5">
          <span className="self-start rounded-chip bg-gold-light px-3 py-1 text-[12px] font-medium text-[#6E5420]">
            {t('pay.badge')}
          </span>
          <h1 className="text-h3">{t('pay.title', { title: event.title })}</h1>
          <p className="text-body text-ink-muted">{t('pay.body')}</p>
        </div>

        {pending && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-surface-muted px-4 py-3">
            <span className="text-[13.5px]">{t('pay.pendingOrder')}</span>
            <LinkButton variant="primary" href={`/${locale}/checkout/${pending.id}`}>
              {t('pay.resume')}
            </LinkButton>
          </div>
        )}

        {packages === null ? (
          <Spinner label={t('auth.loading')} />
        ) : (
          <PackagePicker
            packages={packages}
            designPriceHalalas={designPrice}
            busy={busy}
            onChoose={(id) => void choose(id)}
            locale={locale}
            t={t}
          />
        )}

        {/* This screen stands in for the dashboard too, and the dashboard is
            where «مناسبة جديدة» lives — so it has to be offered here as well. */}
        <div className="flex flex-wrap gap-2.5 border-t border-line-soft pt-4">
          <LinkButton variant="secondary" href={`/${locale}/events/${event.id}/settings`}>
            {t('pay.editDetails')}
          </LinkButton>
          <LinkButton variant="ghost" href={`/${locale}/events/new`}>
            {t('event.createCta')}
          </LinkButton>
        </div>
      </Card>

      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}
