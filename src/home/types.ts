export const plain = (s?: string) =>
  (s || '').toLocaleLowerCase('hu-HU').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export type Expense = {
  id: string;
  merchant: string;
  amount: number;
  purchasedAt: string;
  category: 'élelmiszer' | 'háztartás' | 'közlekedés' | 'egészség' | 'szórakozás' | 'egyéb';
  note?: string;
  source: 'manual' | 'qr' | 'ocr';
  receiptCode?: string;
  shoppingPurchaseGroupId?: string;
  // Csak kifejezett visszavonásból származhat, a nyugta maga megmarad.
  pendingReceipt?: { group: string; rows: { id: string; request?: string; quantity?: number; amount?: number }[] };
  renewalId?: string;
  journalId?: string;
};

export type ShoppingCategory = 'élelmiszer' | 'háztartás' | 'gyógyszertár' | 'egyéb';

export type ShoppingItem = {
  id: string;
  title: string;
  quantity?: string; // A régi és kézi bejegyzéseknél szabad szöveg.
  note?: string;
  category: ShoppingCategory;
  amount?: number; // A teljes tétel tényleges ára.
  completed: boolean;
  createdAt: string;
  completedAt?: string;
  purchasedOn?: string;
  purchaseGroupId?: string;
  procurementId?: string;
  stockQuantity?: number;
  stockUnit?: string;
};

export type AssetDates = {
  itemId: string;
  warrantyStart?: string;
  warrantyEnd?: string;
  maintenance?: string;
  warrantyId?: string;
  maintenanceId?: string;
};

let sequence = 0;
export function id(): string {
  return [Date.now().toString(36), (++sequence).toString(36), Math.random().toString(36).slice(2, 12)].join('-');
}

const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function dayKey(date = new Date()): string {
  const parts = dateFormat.formatToParts(date);
  return ['year', 'month', 'day'].map(key => parts.find(p => p.type === key)?.value).join('-');
}

export function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value < '1900-01-01') return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const numberFormat = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 2 });
export function money(amount?: number): string {
  return amount === undefined ? 'Nincs megadva' : numberFormat.format(amount) + ' Ft';
}
