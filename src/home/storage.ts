// A változások sorosítása a queueAppStorageWrite feladata. Egyetlen kis index
// cseréje a commit pont, nem a (weben nem atomi) multiSet sikerére építünk.
type Store = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiSet(entries: [string, string][]): Promise<void>;
  multiGet(keys: string[]): Promise<ReadonlyArray<readonly [string, string | null]>>;
  multiRemove(keys: string[]): Promise<void>;
};
type RecordInfo = { slot: number; count: number; size: number };
type Index = Record<string, RecordInfo>;
const indexKey = '@fizrutin/v10-index';
const oldJournal = '@fizrutin/import-transaction';
const partSize = 180000; // Egy SQLite CursorWindow-ba Unicode szövegnél is belefér.
const partKey = (key: string, slot: number, i: number) => key + '/v10/' + slot + '/' + i;

export function createStorage(store: Store) {
  async function index(): Promise<Index> {
    const raw = await store.getItem(indexKey);
    if (raw === null) return {};
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.entries(data as Index).some(([k, v]) => !k.startsWith('@fizrutin/') ||
          !v || ![0, 1].includes(v.slot) || !Number.isSafeInteger(v.count) || v.count < 1 ||
          v.count > 4096 || !Number.isSafeInteger(v.size) || v.size < 0)) {
      throw new Error('A helyi mentés indexe sérült.');
    }
    return data;
  }

  async function getItem(key: string) {
    const info = (await index())[key];
    if (!info) return store.getItem(key); // Érintetlen v9-es adatok.
    const keys = Array.from({ length: info.count }, (_, i) => partKey(key, info.slot, i));
    const parts = new Map(await store.multiGet(keys));
    const value = keys.map(k => parts.get(k)).join('');
    if (keys.some(k => parts.get(k) == null) || value.length !== info.size) {
      throw new Error('A helyi mentés egyik része hiányzik.');
    }
    return value;
  }

  async function multiSet(entries: [string, string][]) {
    const next = await index();
    const writes: [string, string][] = [];
    const obsolete: string[] = [];
    for (const [key, value] of new Map(entries)) {
      const old = next[key];
      const slot = old?.slot === 0 ? 1 : 0;
      let count = 0;
      let start = 0;
      do {
        let end = Math.min(value.length, start + partSize);
        const code = value.charCodeAt(end - 1);
        if (end < value.length && code >= 0xd800 && code <= 0xdbff) end--;
        writes.push([partKey(key, slot, count++), value.slice(start, end)]);
        start = end;
      } while (start < value.length);
      next[key] = {slot, count, size: value.length};
      if (old) {
        for (let i = 0; i < old.count; i++) obsolete.push(partKey(key, old.slot, i));
      } else obsolete.push(key);
    }
    await store.multiSet(writes);
    await store.setItem(indexKey, JSON.stringify(next));
    // Megszakításkor a másik rekesz láthatatlan, a következő írás újra felhasználja.
    if (obsolete.length) await store.multiRemove(obsolete).catch(() => undefined);
  }

  async function recoverPendingImportTransaction() {
    const raw = await store.getItem(oldJournal);
    if (raw === null) return;
    const journal = JSON.parse(raw);
    if (journal?.version !== 1 || !Array.isArray(journal.originals) ||
        !journal.originals.every((e: unknown) => Array.isArray(e) && e.length === 2 &&
          typeof e[0] === 'string' && e[0].startsWith('@fizrutin/') &&
          (e[1] === null || typeof e[1] === 'string'))) {
      throw new Error('A félbemaradt import helyreállítási adata sérült.');
    }
    for (const [key, value] of journal.originals) {
      if (value === null) await store.removeItem(key);
      else await store.setItem(key, value);
    }
    await store.removeItem(oldJournal);
  }

  return { getItem, multiSet, setItem: (k: string, v: string) => multiSet([[k, v]]), recoverPendingImportTransaction };
}
