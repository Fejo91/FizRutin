import type { ShoppingItem } from '../home/types';

export const shoppingId = 'fizrutin-shopping-list';
export const shoppingChannel = 'shopping-list';
type Summary = { title: string; body: string };
type Displayed = { identifier: string; title?: string | null; body?: string | null; kind?: unknown };
type Adapter = {
  presented: () => Promise<Displayed[]>;
  canShow: () => Promise<boolean>;
  dismiss: (identifier: string) => Promise<void>;
  show: (summary: Summary) => Promise<void>;
};

function shoppingSummary(items: ShoppingItem[]): Summary | undefined {
  const preview: string[] = [];
  let count = 0;
  for (const item of items) {
    if (item.completed) continue;
    count++;
    if (count <= 3) preview.push(item.title + (item.quantity ? ' (' + item.quantity + ')' : ''));
  }
  if (!count) return;
  return {
    title: 'Bevásárlólista · ' + count + ' tétel',
    body: preview.join(', ') + (count > 3 ? ' és még ' + (count - 3) : ''),
  };
}

// A rögzített összefoglaló nem időzített riasztás. Az eszközön látható
// példányt vizsgáljuk, nem a legutóbbi indításkor eltett azonosítót.
export async function syncShoppingState(adapter: Adapter, items: ShoppingItem[], active: boolean) {
  const wanted = active ? shoppingSummary(items) : undefined;
  const visible = await adapter.presented();
  const available = !!wanted && await adapter.canShow();
  let current: Displayed | undefined;
  for (const entry of visible) {
    if (entry.identifier !== shoppingId && entry.kind !== shoppingChannel) continue;
    if (available && entry.identifier === shoppingId) current = entry;
    else await adapter.dismiss(entry.identifier);
  }
  if (available && wanted && (current?.title !== wanted.title || current.body !== wanted.body)) {
    await adapter.show(wanted);
  }
}
