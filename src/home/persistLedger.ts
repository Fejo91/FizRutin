import type { Ledger, Home } from './ledger';

type Entry = [string, string];
type Saved = {ledger: Ledger; active: boolean};
type Reader = {getItem: (key:string)=>Promise<string|null>};
export const keys = {
  expenses: '@fizrutin/expenses', shopping: '@fizrutin/shopping-list', active: '@fizrutin/shopping-active',
  home: '@fizrutin/home', movements: '@fizrutin/movements',
};

// A mozgásnapló lehet több MB is. Egy ár, határidő vagy beállítás javításánál
// ne készítsünk róla új JSON-t, de változáskor ugyanazon tranzakcióhoz tartozik.
export function createLedgerStorage(commit: (entries: Entry[])=>Promise<void>) {
  let saved: Saved | undefined;
  async function write(ledger: Ledger, active:boolean, extra?: Entry[]) {
    const entries = extra ? [...extra] : [];
    const previous = extra ? undefined : saved?.ledger;
    if (previous?.expenses !== ledger.expenses) entries.push([keys.expenses, JSON.stringify(ledger.expenses)]);
    if (previous?.shopping !== ledger.shopping) entries.push([keys.shopping, JSON.stringify(ledger.shopping)]);
    if (extra || saved?.active !== active) entries.push([keys.active, String(active)]);
    if (previous?.home !== ledger.home) {
      const {movements,...stock} = ledger.home.stock;
      entries.push([keys.home, JSON.stringify({...ledger.home,stock})]);
      if (previous?.home.stock.movements !== movements) entries.push([keys.movements, JSON.stringify(movements)]);
    }
    if (entries.length) await commit(entries);
    saved = {ledger,active};
  }
  return {write, reset: () => {saved=undefined;}};
}

export async function readLedgerStorage(storage: Reader) {
  const [rawExpenses, rawShopping, active, rawHome, log] = await Promise.all([
    storage.getItem(keys.expenses), storage.getItem(keys.shopping), storage.getItem(keys.active),
    storage.getItem(keys.home), storage.getItem(keys.movements),
  ]);
  if (active !== null && active !== 'true' && active !== 'false') throw new Error('Sérült listabeállítás.');
  if (rawHome === null && log !== null) throw new Error('Hiányos a helyi leltár.');
  let home: Home | undefined;
  if (rawHome !== null) {
    const parsed: Home = JSON.parse(rawHome);
    home = log === null ? parsed : {...parsed, stock: {...parsed.stock, movements: JSON.parse(log)}};
    if (!home?.stock?.movements) throw new Error('Hiányos a helyi leltár.');
  }
  return {rawExpenses,rawShopping,active,home};
}
