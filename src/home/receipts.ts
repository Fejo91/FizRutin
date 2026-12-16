import { dayKey, Expense, ShoppingItem } from './types';
import { isOpen, StockData, syncShoppingDetails } from './stock';
import type { Ledger } from './ledger';

type Pending = NonNullable<Expense['pendingReceipt']>;
type Line = Pending['rows'][number];
type Match = { receipt: Expense; line: Line; row: ShoppingItem };
export type ReceiptChoice = {
  before: Ledger; separate: Ledger; restored?: Ledger;
  candidates: Match[];
  alternatives: (Match & {restore:()=>Ledger})[];
};

export function validateReceipts(expenses: Expense[], shopping: ShoppingItem[], stock: StockData['stock']) {
  if (!expenses.some(e => e.pendingReceipt !== undefined)) return;
  const open = new Set(shopping.filter(i => !i.completed && !i.procurementId).map(i => i.id));
  const requests = new Set(stock.requests.map(r => r.id));
  const groups = new Set(shopping.filter(i => i.completed).map(i => i.purchaseGroupId));
  const reserved = new Set<string>();
  const singles = new Set<string>();
  const fail = () => { throw new Error('Sérült vagy ellentmondó visszavont nyugtakapcsolat.'); };
  for (const e of expenses) {
    const p = e.pendingReceipt;
    if (p === undefined) continue;
    if (!p || e.renewalId || typeof p.group !== 'string' || !p.group.trim() ||
        reserved.has(p.group) || !Array.isArray(p.rows) || !p.rows.length ||
        (groups.has(p.group) ? e.shoppingPurchaseGroupId !== p.group : !!e.shoppingPurchaseGroupId)) fail();
    reserved.add(p.group);
    for (const line of p.rows) {
      if (!line || typeof line.id !== 'string' || !line.id.trim() ||
          (line.amount !== undefined && (!Number.isSafeInteger(line.amount) || line.amount <= 0))) fail();
      if (line.request !== undefined) {
        if (!requests.has(line.request) || !Number.isFinite(line.quantity) || !(line.quantity! > 0)) fail();
      } else {
        if (line.quantity !== undefined || !open.has(line.id) || singles.has(line.id)) fail();
        singles.add(line.id);
      }
    }
  }
}

function reconcile(expenses: Expense[], shopping: ShoppingItem[]) {
  const groups = new Map<string,string>();
  for (const row of shopping) {
    if (row.completed && row.purchaseGroupId && row.purchasedOn) groups.set(row.purchaseGroupId, row.purchasedOn);
  }
  let dirty = false;
  const updated = expenses.map(e => {
    if (!e.shoppingPurchaseGroupId) return e;
    const date = groups.get(e.shoppingPurchaseGroupId);
    if (date === e.purchasedAt) return e;
    dirty = true;
    return date ? {...e, purchasedAt: date} : {...e, shoppingPurchaseGroupId: undefined};
  });
  return dirty ? updated : expenses;
}

// Az átvétel új sorazonosítót is kaphat (részátvétel, rendelés).
// Egyezéshez az eredeti kézi sor vagy a konkrét igény ÉS mennyiség kell.
// Az azonos összeg, név vagy vásárlási nap soha nem hoz létre kapcsolatot.
export function resolveReceipts(before: Ledger, result: StockData, next: Ledger, choose?: (c: ReceiptChoice) => void): Ledger {
  const undone = result.undonePurchase;
  const {shopping,expenses} = next;
  if (shopping === before.shopping || !expenses.some(e => e.shoppingPurchaseGroupId || e.pendingReceipt)) return next;
  const oldCompleted = new Set(before.shopping.filter(i => i.completed).map(i => i.id));
  const open = new Set(shopping.filter(i => !i.completed).map(i => i.id));
  const requests = new Set(next.home.stock.requests.filter(isOpen).map(r => r.id));
  const newRows = new Map<string, ShoppingItem>();
  for (const row of shopping) {
    if (row.completed && !oldCompleted.has(row.id)) newRows.set(row.procurementId ? 'r:'+row.procurementId : 's:'+row.id, row);
  }
  const candidates: Match[] = [];
  let dirty = false;
  const updated = expenses.map(e => {
    let pending = e.pendingReceipt;
    if (undone?.purchaseGroupId && undone.purchaseGroupId === e.shoppingPurchaseGroupId) {
      const row: Line = {id:undone.id, request:undone.procurementId, quantity:undone.stockQuantity, amount:undone.amount};
      pending = {group:undone.purchaseGroupId, rows:[row,...(pending?.rows ?? [])]};
    }
    if (!pending) return e;
    const rows = pending.rows.filter(line => {
      const row = newRows.get(line.request ? 'r:'+line.request : 's:'+line.id);
      if (row) candidates.push({receipt:e,line,row});
      return line.request ? requests.has(line.request) : open.has(line.id);
    });
    if (pending === e.pendingReceipt && rows.length === pending.rows.length) return e;
    dirty = true;
    return {...e,pendingReceipt: rows.length ? {...pending,rows} : undefined};
  });
  const clean = dirty ? updated : expenses;
  const separate = {...next, expenses: reconcile(clean,shopping)};
  if (!candidates.length) return separate;

  const openBefore = new Set(before.shopping.filter(i=>!i.completed).map(i=>i.id));
  const restore = (selection: Match[]) => {
    const relink = new Map<string,string>();
    const restoredRows = new Map<string,ShoppingItem>();
    const consumed = new Set<Line>();
    for (const {receipt,line,row} of selection) {
      const group = receipt.pendingReceipt!.group;
      relink.set(receipt.id,group);
      consumed.add(line);
      restoredRows.set(row.id,{...row, purchaseGroupId:group, purchasedOn:receipt.purchasedAt,
        amount:row.amount ?? (line.request && !openBefore.has(row.id) ? line.amount : undefined)});
    }
    const linked = clean.map(e => {
      if (!relink.has(e.id)) return e;
      const rows = e.pendingReceipt?.rows.filter(line=>!consumed.has(line));
      return {...e,shoppingPurchaseGroupId:relink.get(e.id),
        pendingReceipt:rows?.length ? {...e.pendingReceipt!,rows} : undefined};
    });
    const items = shopping.map(i => restoredRows.get(i.id) ?? i);
    const {stock} = syncShoppingDetails({shopping:items,stock:next.home.stock});
    return {shopping:items, home:stock === next.home.stock ? next.home : {...next.home,stock}, expenses:reconcile(linked,items)};
  };

  const today = dayKey();
  const exact = candidates.filter(m => m.line.quantity === m.row.stockQuantity && m.receipt.purchasedAt <= today);
  const targetCount = new Set(candidates.map(m=>m.row.id)).size;
  const unambiguous = exact.length === targetCount && new Set(exact.map(m=>m.row.id)).size === targetCount;
  const restored = unambiguous ? restore(exact) : undefined;
  // Több azonos részletből nem találgatunk. Összevont mennyiségnél a felhasználó
  // visszaléphet és részenként állíthatja vissza az eredeti bizonylatokat.
  const alternatives = !restored && targetCount === 1
    ? exact.map(m=>({...m,restore:()=>restore([m])})) : [];
  if (!choose && !restored) throw new Error('Korábbi nyugta tartozik az igényhez. Vedd át részenként vagy válassz új vásárlást.');
  choose?.({before, restored, separate, candidates, alternatives});
  return restored ?? before;
}
