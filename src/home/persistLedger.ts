import type { Ledger, Home } from './ledger';
import type { CommitResult, PageUpdate, StorageEntry } from './storage';

type Entry = [string, string];
type Saved = {ledger: Ledger; active: boolean};
type Reader = {
  getItem(key:string): Promise<string|null>;
  getItems?(keys:string[]): Promise<(string|null)[]>;
};
export const keys = {
  expenses: '@fizrutin/expenses', shopping: '@fizrutin/shopping-list', active: '@fizrutin/shopping-active',
  home: '@fizrutin/home', movements: '@fizrutin/movements',
  items: '@fizrutin/stock-items', requests: '@fizrutin/stock-requests',
  topics: '@fizrutin/journal-topics', plans: '@fizrutin/journal-plans', entries: '@fizrutin/journal-entries',
};

// A tömbök elején vannak az új mozgások. Hátulról számozott, fix szélességű
// lapokkal a régi lapokat nem tolja el az új bejegyzés. A sorok immutábilisak:
// az előző, sikeresen mentett állapothoz képest egy régi sor cseréjét is észrevesszük.
function collect(entries: StorageEntry[], key: string, width: number, rows: unknown[], prev?: unknown[]) {
  if (rows === prev) return;
  const changed: PageUpdate['changed'] = [];
  for (let offset = 0; offset < rows.length; offset += width) {
    const end = rows.length - offset;
    const size = Math.min(end, width);
    if (prev && size === Math.min(prev.length - offset, width)) {
      let i = 1;
      while (i <= size && rows[end - i] === prev[prev.length - offset - i]) i++;
      if (i > size) continue;
    }
    changed.push([offset / width, JSON.stringify(rows.slice(end - size, end))]);
  }
  if (changed.length || rows.length !== prev?.length) entries.push([key, {rows:rows.length, width, changed}]);
}

type Commit = (entries: StorageEntry[])=>Promise<CommitResult>;
export function createLedgerStorage(commit: Commit, replaceDamaged?: Commit) {
  let saved: Saved | undefined;
  let queue = Promise.resolve();
  async function save(ledger: Ledger, active:boolean, extra?: Entry[], damaged=false) {
    let persist = commit;
    if (damaged) {
      const all = new Map(extra);
      if (!replaceDamaged || !all.has('@fizrutin/tasks') || !all.has('@fizrutin/settings')) {
        throw new Error('Sérült állapotból kizárólag teljes mentés állítható vissza.');
      }
      persist = replaceDamaged;
    }
    const entries: StorageEntry[] = extra ? [...extra] : [];
    // Importnál mindent együtt rögzítünk, az előző referenciáktól függetlenül.
    const previous = extra ? undefined : saved?.ledger;
    const before = previous?.home.stock;
    const {items, requests, movements, locations, categories} = ledger.home.stock;
    collect(entries, keys.items, 16, items, before?.items);
    collect(entries, keys.requests, 32, requests, before?.requests);
    collect(entries, keys.movements, 100, movements, before?.movements);
    collect(entries, keys.expenses, 64, ledger.expenses, previous?.expenses);
    collect(entries, keys.shopping, 64, ledger.shopping, previous?.shopping);
    const journal = ledger.home.garage;
    const prev = previous?.home.garage;
    collect(entries, keys.topics, 32, journal?.vehicles ?? [], prev?.vehicles ?? (previous ? [] : undefined));
    collect(entries, keys.plans, 32, journal?.plans ?? [], prev?.plans ?? (previous ? [] : undefined));
    collect(entries, keys.entries, 64, journal?.entries ?? [], prev?.entries ?? (previous ? [] : undefined));
    if (extra || saved?.active !== active) entries.push([keys.active, String(active)]);
    if (!previous || previous.home.documents !== ledger.home.documents || previous.home.alerts !== ledger.home.alerts ||
        before?.locations !== locations || before?.categories !== categories || !!prev !== !!journal ||
        previous.home.groups !== ledger.home.groups) {
      entries.push([keys.home, JSON.stringify({documents:ledger.home.documents,alerts:ledger.home.alerts,
        stock:{locations,categories}, layout:ledger.home.groups ? 3 : 2, journal:!!journal, groups:ledger.home.groups})]);
    }
    const result=entries.length ? await persist(entries) : undefined;
    saved = {ledger,active};
    return result;
  }
  function write(ledger: Ledger, active:boolean, extra?: Entry[], damaged=false) {
    const next = queue.then(()=>save(ledger,active,extra,damaged));
    queue = next.then(()=>undefined,()=>undefined);
    return next;
  }
  return {
    write,
    reset: () => {saved=undefined;},
    hydrate: (ledger: Ledger, active:boolean) => {saved={ledger,active};},
  };
}

export async function readLedgerStorage(storage: Reader) {
  const names = [keys.expenses, keys.shopping, keys.active, keys.home, keys.movements, keys.items, keys.requests,
    keys.topics, keys.plans, keys.entries];
  const [rawExpenses, rawShopping, active, rawHome, log, items, requests, topics, plans, entries] = storage.getItems
    ? await storage.getItems(names) : await Promise.all(names.map(k=>storage.getItem(k)));
  const incomplete = () => new Error('Hiányos vagy ismeretlen formátumú helyi leltár.');
  if (active !== null && active !== 'true' && active !== 'false') throw new Error('Sérült listabeállítás.');
  let home: Home | undefined;
  let paged = false;
  if (rawHome !== null) {
    const parsed: Home & {layout?: number; journal?:boolean} = JSON.parse(rawHome);
    if (!parsed?.stock) throw incomplete();
    if (parsed.layout === 1 || parsed.layout === 2 || parsed.layout === 3) {
      if (parsed.layout===3 ? !Array.isArray(parsed.groups) : parsed.groups!==undefined) throw incomplete();
      if (items === null || requests === null || log === null ||
          rawShopping === null || rawExpenses === null || active === null) throw incomplete();
      home = {documents:parsed.documents, alerts:parsed.alerts, stock:{...parsed.stock,
        items:JSON.parse(items), requests:JSON.parse(requests), movements:JSON.parse(log)}};
      if (parsed.layout === 3) home.groups=parsed.groups;
      if (parsed.layout >= 2) {
        if (typeof parsed.journal!=='boolean' || topics===null || plans===null || entries===null) throw incomplete();
        if (parsed.journal) home.garage = {vehicles:JSON.parse(topics), plans:JSON.parse(plans), entries:JSON.parse(entries)};
        else if (topics!=='[]' || plans!=='[]' || entries!=='[]') throw incomplete();
      }
      paged = parsed.layout>=2;
    } else {
      // v10: a napló az Otthonban vagy külön kulcsban is lehetett.
      if (parsed.layout !== undefined || items!==null || requests!==null) throw incomplete();
      home = log === null ? parsed : {...parsed, stock: {...parsed.stock, movements:JSON.parse(log)}};
    }
    if (!Array.isArray(home.stock.movements) || !Array.isArray(home.stock.items) || !Array.isArray(home.stock.requests)) throw incomplete();
  }
  if (!paged && (topics!==null || entries!==null || plans!==null)) throw incomplete();
  if (!home && (items!==null || requests!==null || log!==null)) throw incomplete();
  return {rawExpenses,rawShopping,active,home,paged};
}
