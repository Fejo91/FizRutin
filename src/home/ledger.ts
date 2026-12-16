import type { AssetDates, Expense, ShoppingItem } from './types';
import { emptyDeadlines, setAssetArchived, setAssetDates, validateDeadlines, DeadlineState, DeadlineBook } from './deadlines';
import { emptyStock, StockData, StockState, validateStock } from './stock';

export type Preferences = { mode: 'immediate' | 'daily' | 'off'; time: string };
export type Home = { stock: StockState; documents: DeadlineState; alerts: Preferences };
export type Ledger = { home: Home; expenses: Expense[]; shopping: ShoppingItem[] };
export function emptyHome(): Home {
  return {stock: emptyStock(), documents: emptyDeadlines(), alerts: {mode: 'immediate', time: '09:00'}};
}

export function validateHome(input: unknown, shopping: ShoppingItem[], expenses: Expense[]): Home {
  const raw = input as Partial<Home> | null;
  const alerts = raw?.alerts;
  if (!raw || !alerts || !['immediate','daily','off'].includes(alerts.mode) ||
      typeof alerts.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(alerts.time)) {
    throw new Error('Az Otthon adatai vagy az értesítési beállítások hiányosak.');
  }
  const stock = validateStock(raw.stock, shopping);
  const documents = checkedDocuments(raw.documents, expenses, stock);
  return {stock, documents, alerts: {mode: alerts.mode, time: alerts.time}};
}

function checkedDocuments(value: unknown, expenses: Expense[], stock: StockState) {
  const items = new Map(stock.items.map(i => [i.id, i]));
  const documents = validateDeadlines(value, expenses, new Set(items.keys()));
  for (const d of documents.deadlines) {
    if (d.link) {
      const item = items.get(d.itemId!);
      if (item?.kind !== 'durable') throw new Error('Hibás garancia- vagy karbantartási kapcsolat.');
      if (item.archived && !d.archived) throw new Error('Előbb állítsd vissza a kapcsolt tárgyat a leltárban.');
    }
  }
  if (documents.warrantyStarts?.some(w => items.get(w.itemId)?.kind !== 'durable')) {
    throw new Error('Ismeretlen garanciakezdet.');
  }
  return documents;
}

export function changeDeadline(current: Ledger, change: (data: DeadlineBook) => DeadlineBook): Ledger {
  const {state, expenses} = change({state: current.home.documents, expenses: current.expenses});
  const documents = checkedDocuments(state, expenses, current.home.stock);
  return {...current, expenses, home: {...current.home, documents}};
}

// Egyetlen React állapot és tartós tranzakció. A bizonylat önálló költés marad,
// ha a vásárlási csoport utolsó sorát visszavonták vagy törölték.
export function changeStock(current: Ledger, change: (data: StockData) => StockData, dates?: AssetDates): Ledger {
  const {home} = current;
  const {stock, shopping} = change({stock: home.stock, shopping: current.shopping});
  let documents = home.documents;
  if (dates) {
    const item = stock.items.find(i => i.id === dates.itemId);
    if (!item || item.kind !== 'durable') throw new Error('A tartós tárgy nem található.');
    documents = setAssetDates(documents, dates, item.title);
  }
  if (stock.items !== home.stock.items && documents.deadlines.length) {
    const old = new Map(home.stock.items.map(i => [i.id,i.archived]));
    for (const item of stock.items) {
      if (old.has(item.id) && old.get(item.id) !== item.archived) {
        documents = setAssetArchived(documents, item.id, item.archived);
      }
    }
  }
  let expenses = current.expenses;
  if (shopping !== current.shopping && expenses.some(e => e.shoppingPurchaseGroupId)) {
    const groups = new Map(shopping.filter(i => i.completed && i.purchaseGroupId).map(i => [i.purchaseGroupId, i.purchasedOn]));
    expenses = expenses.map(e => {
      if (!e.shoppingPurchaseGroupId) return e;
      const date = groups.get(e.shoppingPurchaseGroupId);
      return date ? {...e, purchasedAt: date} : {...e, shoppingPurchaseGroupId: undefined};
    });
  }
  if (documents !== home.documents) checkedDocuments(documents, expenses, stock);
  return {shopping, expenses, home: stock === home.stock && documents === home.documents ? home : {...home, stock, documents}};
}
