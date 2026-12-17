export const PAYMENT_SUMMARY_ID = 'fizrutin-payment-summary';
export const PAYMENT_SUMMARY_CHANNEL = 'payment-summary';

type SummaryTask = {
  title: string;
  itemType?: 'payment' | 'reminder';
  paymentType?: string;
  amount?: number;
  monthlyAmount?: number;
};

export type PaymentSummaryEntry = {
  task: SummaryTask;
  settlementTask: SummaryTask;
  settlementIsPaid: boolean;
  settlementConflict: boolean;
  settlementAmount?: number;
  activityStatus: string;
};

export type PaymentSummary = {
  title: string;
  body: string;
  count: number;
  knownAmount: number;
  unknownAmountCount: number;
};

export function buildPaymentSummary(
  entries: PaymentSummaryEntry[],
  formatAmount: (amount: number) => string
): PaymentSummary | null {
  const unpaid = entries.filter((entry) =>
    entry.task.itemType !== 'reminder' &&
    !entry.settlementIsPaid &&
    ['late', 'active', 'upcoming'].includes(entry.activityStatus)
  );
  if (unpaid.length === 0) return null;

  let knownAmount = 0;
  let unknownAmountCount = 0;
  for (const entry of unpaid) {
    const task = entry.settlementTask;
    // A pontos havi részlet eltérhet a kerekített átlagtól. Régi hívóknál
    // (nincs előfordulási dátum) megmarad a korábbi alapértelmezés.
    const amount = 'settlementAmount' in entry ? entry.settlementAmount : task.monthlyAmount ?? task.amount;
    if (entry.settlementConflict || task.paymentType === 'nincs összeg' ||
        amount === undefined || !Number.isFinite(amount) || amount < 0) {
      unknownAmountCount += 1;
    } else {
      knownAmount += amount;
    }
  }
  const preview = unpaid.slice(0, 3).map(({ task }) =>
    task.title.replace(/\s+/g, ' ').trim().slice(0, 60)
  ).join(', ');
  const amountLabel = unknownAmountCount === unpaid.length
    ? 'Összeg nincs megadva'
    : `${unknownAmountCount ? 'Ismert részösszeg: ' : ''}${formatAmount(knownAmount)}`;
  const unknownLabel = unknownAmountCount > 0 && unknownAmountCount < unpaid.length
    ? ` · ${unknownAmountCount} tétel összeg nélkül`
    : '';
  const remainingLabel = unpaid.length > 3 ? ` és még ${unpaid.length - 3}` : '';
  return {
    title: `Rendezetlen fizetések · ${unpaid.length} tétel`,
    body: `${amountLabel}${unknownLabel}\n${preview}${remainingLabel}`,
    count: unpaid.length,
    knownAmount,
    unknownAmountCount,
  };
}

export type SummaryAvailability = 'ready' | 'permissionDenied' | 'channelDisabled';

export type PaymentSummaryAdapter = {
  availability: () => Promise<SummaryAvailability>;
  presented: () => Promise<{ title?: string | null; body?: string | null } | undefined>;
  show: (summary: PaymentSummary) => Promise<void>;
  dismiss: () => Promise<void>;
};

// Egyetlen azonosító, soros frissítés: gyors rendezés/visszavonás/import esetén
// a legutolsó állapot nyer, a régebbi aszinkron válasz nem állíthatja vissza.
export function createPaymentSummarySync(adapter: PaymentSummaryAdapter) {
  let queue: Promise<unknown> = Promise.resolve();
  let revision = 0;
  return (summary: PaymentSummary | null, enabled: boolean) => {
    const currentRevision = ++revision;
    const snapshot = summary ? { ...summary } : null;
    const operation = queue.catch(() => undefined).then(async () => {
      if (currentRevision !== revision) return undefined;
      if (!enabled || !snapshot) {
        await adapter.dismiss();
      }
      const availability = await adapter.availability();
      if (currentRevision !== revision) return undefined;
      if (!enabled || !snapshot || availability !== 'ready') return availability;
      const presented = await adapter.presented();
      if (currentRevision !== revision) return undefined;
      if (presented?.title !== snapshot.title || presented?.body !== snapshot.body) {
        await adapter.show(snapshot);
      }
      return availability;
    });
    queue = operation;
    return operation;
  };
}
