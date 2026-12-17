import { beforeRestoreKey } from './backupPolicy';

// A queueAppStorageWrite egy íróra korlátozza az adattár használatát.
// A commit egyetlen indexcsere. A multiSet a weben részlegesen is sikerülhet,
// ezért az aktuális index által hivatkozott rekeszt soha nem írjuk felül.
type Store = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiSet(entries: [string, string][]): Promise<void>;
  multiGet(keys: string[]): Promise<ReadonlyArray<readonly [string, string | null]>>;
  multiRemove(keys: string[]): Promise<void>;
  getAllKeys?(): Promise<readonly string[]>;
};

type RecordInfo = { slot: number; count: number; size: number; sum?: number };
// A tömör lapleírók az indexben maradnak; egy megváltozott lap csak
// a saját rekeszét váltja, a többire továbbra is az előző leíró mutat.
type Page = [slot: number, partCount: number, checksum: number];
type Table = { rows: number; width: number; pages: Page[] };
type Index = Record<string, RecordInfo | Table>;
type Snapshot = {space: string; index: Index};
export type PageUpdate = { rows: number; width: number; changed: [number, string][] };
export type StorageEntry = [string, string | PageUpdate];
export type CommitResult = void | 'verified';
type PendingSwitch = {previous:string|null; manifest:string; isImport:boolean};
export class UncertainWrite extends Error {
  constructor() {
    super('Nem állapítható meg, melyik mentés aktív. Az írásokat az adatok újbóli ellenőrzéséig leállítottuk.');
  }
}

const indexKey = '@fizrutin/v10-index';
const oldJournal = '@fizrutin/import-transaction';
const partSize = 180000;
const maxParts = 4096;
const error = () => new Error('A helyi mentés indexe sérült vagy hiányos.');
const validCount = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= maxParts;
const validSum = (n: number) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const validSlot = (n: number) => n === 0 || n === 1;
const pageKey = (key: string, page: number) => key + '/page/' + page;
const partKey = (key: string, slot: number, i: number) => key + '/v10/' + slot + '/' + i;

// Véletlen adatsérülést ismerünk fel, nem hitelesítésre szolgál.
function checksum(value: string) {
  let sum = 2166136261;
  for (let i = 0; i < value.length; i++) sum = Math.imul(sum ^ value.charCodeAt(i), 16777619);
  return sum >>> 0;
}

function encodeIndex(index: Index, space: string) {
  const json = JSON.stringify(space ? {space,index} : index);
  const encoded = 'p1:' + checksum(json) + ':' + json;
  if (encoded.length > partSize) throw new Error('A helyi mentés indexe túl nagy.');
  return encoded;
}

function decodeIndex(raw: string | null): Snapshot {
  if (raw === null) return {space:'',index:{}};
  const legacy = !raw.startsWith('p1:');
  if (!legacy) {
    const split = raw.indexOf(':', 3);
    const json = raw.slice(split + 1);
    if (split < 4 || raw.slice(3, split) !== String(checksum(json))) throw error();
    raw = json;
  }
  const parsed = JSON.parse(raw);
  const space = parsed?.space;
  if (space !== undefined && (legacy || typeof space !== 'string' ||
      !/^@fizrutin\/recovered\/[a-z\d-]+\/$/.test(space))) throw error();
  const data: Index = space ? parsed.index : parsed;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw error();
  if (!Object.keys(data).length) throw error();
  for (const [k,v] of Object.entries(data)) {
    if (!k.startsWith('@fizrutin/') || !v || typeof v !== 'object') throw error();
    if ('pages' in v) {
      if (legacy || !Array.isArray(v.pages) || !Number.isSafeInteger(v.rows) || v.rows < 0 ||
          !validCount(v.width) || v.pages.length !== Math.ceil(v.rows / v.width) ||
          v.pages.some(p => !Array.isArray(p) || p.length !== 3 ||
            !validSlot(p[0]) || !validCount(p[1]) || !validSum(p[2]))) throw error();
    } else if (!validSlot(v.slot) || !validCount(v.count) || !Number.isSafeInteger(v.size) || v.size < 0 ||
        v.size > v.count * partSize || (v.sum !== undefined && !validSum(v.sum))) throw error();
  }
  return {space:space ?? '', index:data};
}

function fragments(key: string, slot: number, count: number) {
  return Array.from({length:count}, (_,i)=>partKey(key,slot,i));
}

function keysOf(key: string, info: RecordInfo | Table) {
  return 'pages' in info
    ? info.pages.flatMap(([slot,count],i)=>fragments(pageKey(key,i),slot,count))
    : fragments(key, info.slot, info.count);
}

function stage(writes: [string,string][], key: string, value: string, oldSlot?: number): Page {
  const slot = oldSlot === 0 ? 1 : 0;
  let count = 0, start = 0;
  do {
    let end = Math.min(value.length, start + partSize);
    const code = value.charCodeAt(end - 1);
    if (end < value.length && code >= 0xd800 && code <= 0xdbff) end--;
    writes.push([partKey(key, slot, count++), value.slice(start, end)]);
    start = end;
  } while (start < value.length);
  if (count > maxParts) throw error();
  return [slot, count, checksum(value)];
}

function assemble(key: string, info: RecordInfo | Table, data: Map<string, string | null>) {
  function read(k: string, slot: number, count: number, sum?: number) {
    const values = fragments(k,slot,count).map(part=>data.get(part));
    if (values.some(v=>v == null)) throw new Error('A helyi mentés egyik része hiányzik.');
    const raw = values.join('');
    if (sum !== undefined && checksum(raw) !== sum) throw new Error('A helyi mentés egyik része sérült.');
    return raw;
  }
  if ('pages' in info) {
    const pages = info.pages.map(([slot,count,sum],i)=>{
      const part = read(pageKey(key,i),slot,count,sum);
      if (!part.startsWith('[') || !part.endsWith(']') || part.length < 3) throw error();
      return part.slice(1,-1);
    });
    return '[' + pages.reverse().join(',') + ']';
  }
  const value = read(key,info.slot,info.count,info.sum);
  if (value.length !== info.size) throw new Error('A helyi mentés egyik része hiányzik.');
  return value;
}

export function createStorage(store: Store) {
  const snapshot = async () => decodeIndex(await store.getItem(indexKey));
  let pending:PendingSwitch|undefined;
  const isLocked=()=>!!pending;

  // Az API hibája nem bizonyítja, hogy az indexcsere elmaradt. Amíg ezt
  // vizsgáljuk, egyik rekeszbe sem szabad írni, takarítani sem szabad.
  // A teljes visszaolvasás csak hibánál fut, nem terheli a normál írásokat.
  async function checkSwitch(change:PendingSwitch) {
    const active=await store.getItem(indexKey);
    if (active!==change.manifest && active!==change.previous) throw new UncertainWrite();
    if (active===change.manifest) {
      const {index,space}=decodeIndex(active);
      for (const [k,info] of Object.entries(index)) {
        const key=space+k;
        if ('pages' in info) {
          for (let i=0;i<info.pages.length;i+=32) {
            const batch=info.pages.slice(i,i+32);
            const parts=batch.flatMap(([slot,count],j)=>fragments(pageKey(key,i+j),slot,count));
            const data=new Map(await store.multiGet(parts));
            for (const [j,[slot,count,sum]] of batch.entries()) {
              const keys=fragments(pageKey(key,i+j),slot,count);
              const page=keys.map(part=>data.get(part));
              if (page.some(v=>v==null) || checksum(page.join(''))!==sum) throw error();
            }
          }
        } else {
          assemble(key,info,new Map(await store.multiGet(keysOf(key,info))));
        }
      }
    }
    if (await store.getItem(indexKey)!==active) throw new UncertainWrite();
    return active===change.manifest ? 'applied' as const : 'unchanged' as const;
  }

  async function getItems(keys: string[]) {
    const {index:current,space} = await snapshot();
    const parts = keys.flatMap(k => current[k] ? keysOf(space+k,current[k]) : [space+k]);
    const data = new Map<string,string|null>();
    // Az AsyncStorage natív többkulcsos olvasása a kérésen belül lineárisan
    // keresi az ismétlődést. Korlátos kötegekkel hosszú naplónál sem négyzetes.
    for (let i=0; i<parts.length; i+=128) {
      const pairs = await store.multiGet(parts.slice(i,i+128));
      for (const [k,v] of pairs) data.set(k,v);
    }
    return keys.map(k=>current[k] ? assemble(space+k,current[k],data) : data.get(space+k) ?? null);
  }

  async function getItem(key: string) {
    return (await getItems([key]))[0];
  }

  // Csak az indexet olvassuk, nem töltjük memóriába a mentés tartalmát.
  async function hasItem(key: string) {
    return Object.prototype.hasOwnProperty.call((await snapshot()).index, key);
  }

  async function fingerprint(keys: string[]) {
    const {index:current} = await snapshot();
    const values: unknown[] = [];
    for (const key of keys) {
      const info = current[key];
      if (!info) return null;
      if ('pages' in info) values.push([key,info.rows,info.pages.map(p=>p[2])]);
      else if (info.sum === undefined) return null;
      else values.push([key,info.size,info.sum]);
    }
    return String(checksum(JSON.stringify(values)));
  }

  // Teljes importnál nincsenek közös JS-referenciák, de a régi napló akár
  // több tíz MB-nyi lapja egyezhet. Csak az EGÉSZ tartalom összevetése után
  // tartjuk meg a régi rekeszt: az ellenőrző összeg csak gyors előszűrés.
  async function reusePages(entries:StorageEntry[], {index,space}:Snapshot) {
    const result:StorageEntry[]=[];
    for (const [key,value] of new Map(entries)) {
      const old=index[key];
      if (typeof value==='string') {
        if (old && 'slot' in old && old.size===value.length && old.sum===checksum(value) &&
            await getItem(key)===value) continue;
        result.push([key,value]);
        continue;
      }
      if (!old || !('pages' in old) || old.width!==value.width) {
        result.push([key,value]);
        continue;
      }
      const changed:PageUpdate['changed']=[];
      let candidates:{page:number;json:string;parts:string[]}[]=[], partCount=0;
      const compare=async ()=>{
        const parts=candidates.flatMap(c=>c.parts);
        const values=new Map(await store.multiGet(parts));
        for (const {page,json,parts} of candidates) {
          if (parts.some(k=>values.get(k)==null)) throw error();
          if (parts.map(k=>values.get(k)).join('')!==json) changed.push([page,json]);
        }
        candidates=[]; partCount=0;
      };
      for (const [page,json] of value.changed) {
        const row=old.pages[page];
        if (!row || row[2]!==checksum(json)) {
          changed.push([page,json]);
          continue;
        }
        const parts=fragments(pageKey(space+key,page),row[0],row[1]);
        candidates.push({page,json,parts});
        partCount+=parts.length;
        if (partCount>=16) await compare();
      }
      if (partCount) await compare();
      if (changed.length || value.rows!==old.rows) result.push([key,{...value,changed}]);
    }
    return result;
  }

  async function multiSet(entries: StorageEntry[]):Promise<CommitResult> {
    if (pending) throw new UncertainWrite();
    if (!entries.length) return;
    const raw=await store.getItem(indexKey);
    const current=decodeIndex(raw);
    if (!entries.some(([key])=>key===beforeRestoreKey)) return commit(entries,current,[],raw);
    const changed=await reusePages(entries,current);
    const writes:[string,string][]=[];
    try {
      return await commit(changed,current,writes,raw,true);
    } catch (reason) {
      // Ha az eredeti index még aktív, egy félbemaradt import újonnan
      // lefoglalt rekeszei felszabadíthatók. Kétes kimenetelnél nem törlünk.
      if (!pending && writes.length && await store.getItem(indexKey).catch(()=>undefined)===raw) {
        await store.multiRemove(writes.map(([k])=>k)).catch(()=>undefined);
      }
      throw reason;
    }
  }

  // Csak megerősített teljes importnál. Sérült indexből a szabad rekesz sem
  // állapítható meg biztonságosan. A régi index nyers példánya az új névtér
  // damaged-index kulcsa lesz; a régi töredékek és a régi importnapló maradnak.
  async function replaceDamaged(entries: StorageEntry[]):Promise<CommitResult> {
    if (pending) throw new UncertainWrite();
    if (!store.getAllKeys || !entries.length) throw error();
    const space = '@fizrutin/recovered/'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'/';
    const [all,raw] = await Promise.all([store.getAllKeys(),store.getItem(indexKey)]);
    if (all.some(k=>k.startsWith(space))) throw error();
    const writes: [string,string][] = [[space+'damaged-index',raw ?? 'null']];
    try {
      return await commit(entries,{space,index:{}},writes,raw,true);
    } catch (reason) {
      // Egy sikertelen, nagy helyreállítás ne foglalja el az újrapróbáláshoz
      // szükséges helyet. Bizonytalan kimenetelnél inkább mindent megtartunk.
      if (!pending && await store.getItem(indexKey).catch(()=>undefined) === raw) {
        await store.multiRemove(writes.map(([key])=>key)).catch(()=>undefined);
      }
      throw reason;
    }
  }

  async function commit(entries: StorageEntry[], {index:next,space}: Snapshot, writes: [string,string][],
                        raw:string|null, isImport=false):Promise<CommitResult> {
    if (pending) throw new UncertainWrite();
    const obsolete: string[] = [];
    for (const [key, value] of new Map(entries)) {
      const old = next[key];
      if (!key.startsWith('@fizrutin/') || key === indexKey) throw error();
      const physical = space+key;
      if (!old && !space) obsolete.push(key);
      if (typeof value === 'string') {
        if (old) for (const k of keysOf(physical,old)) obsolete.push(k);
        const [slot,count,sum] = stage(writes,physical,value,old && 'slot' in old ? old.slot : undefined);
        next[key] = {slot,count,size:value.length,sum};
        continue;
      }
      if (old && 'slot' in old) obsolete.push(...keysOf(physical,old));
      const {rows,width,changed} = value;
      if (!Number.isSafeInteger(rows) || rows < 0 || !validCount(width)) throw error();
      const previous = old && 'pages' in old ? old.pages : [];
      const length = Math.ceil(rows/width);
      const pages = old && 'pages' in old && old.width === width ? previous.slice(0,length) : [];
      const retire = (i: number) => {
        if (previous[i]) obsolete.push(...fragments(pageKey(physical,i),previous[i][0],previous[i][1]));
      };
      for (let i=length; i<previous.length; i++) retire(i);
      for (const [i,json] of changed) {
        if (!Number.isSafeInteger(i) || i < 0 || i >= length) throw error();
        retire(i);
        pages[i] = stage(writes,pageKey(physical,i),json,previous[i]?.[0]);
      }
      for (let i=0; i<length; i++) if (!pages[i]) throw error();
      next[key] = {rows,width,pages};
    }
    const manifest = encodeIndex(next,space);
    if (isImport) {
      // Az index csak az összes részlet sikeres írása után cserélődik.
      for (let i=0;i<writes.length;i+=16) await store.multiSet(writes.slice(i,i+16));
    } else if (writes.length) await store.multiSet(writes);
    let result:CommitResult=undefined;
    try {
      await store.setItem(indexKey, manifest);
    } catch (reason) {
      pending={previous:raw,manifest,isImport};
      const outcome=await checkSwitch(pending).catch(()=>{throw new UncertainWrite();});
      pending=undefined;
      if (outcome==='unchanged') throw reason;
      result='verified';
    }
    // Az indexcsere utáni takarítás nem teheti sikertelenné a már végleges mentést.
    if (obsolete.length) await store.multiRemove(obsolete).catch(()=>undefined);
    return result;
  }

  async function recoverPendingImportTransaction() {
    const change=pending;
    const outcome=change ? await checkSwitch(change).catch(()=>{throw new UncertainWrite();}) : undefined;
    await recover();
    pending=undefined;
    if (change) return {outcome,isImport:change.isImport};
  }

  async function recover() {
    const {index:current,space} = await snapshot();
    const raw = space ? null : await store.getItem(oldJournal);
    if (raw !== null) {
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
    if (!store.getAllKeys) return;
    if (!Object.keys(current).length) {
      // Létező darabok index és érintetlen v9-es forrás nélkül nem
      // tekinthetők új telepítésnek. Ne írjuk felül őket a mintával.
      const all = await store.getAllKeys();
      const roots = all.filter(k=>/^@fizrutin\/[a-z\d-]+$/.test(k));
      if (all.some(k=>/^@fizrutin\/[a-z\d-]+(?:\/page\/\d+)?\/v10\//.test(k) || k.startsWith('@fizrutin/recovered/')) &&
          !roots.some(k=>['@fizrutin/tasks','@fizrutin/expenses','@fizrutin/shopping-list','@fizrutin/home'].includes(k))) {
        throw error();
      }
      return;
    }
    const live = new Set(Object.entries(current).flatMap(([k,v])=>keysOf(space+k,v)));
    // Csak az app által darabolt, már nem hivatkozott rekeszt szabad eltávolítani.
    // Az esetleg megszakadt legelső átvitel nyers forrását nem érintjük.
    const all = await store.getAllKeys().catch(()=>[]);
    const existing = new Set(all);
    for (const k of live) if (!existing.has(k)) return;
    const orphans = all.filter(k=>{
      if (!k.startsWith(space)) return false;
      const match = /^(@fizrutin\/[a-z\d-]+)(?:\/page\/\d+)?\/v10\/[01]\/\d+$/.exec(k.slice(space.length));
      return match && current[match[1]] && !live.has(k);
    });
    if (orphans.length) await store.multiRemove(orphans).catch(()=>undefined);
  }

  return { getItem, getItems, hasItem, fingerprint, multiSet, replaceDamaged, isLocked,
    setItem: (k: string, v: string) => multiSet([[k, v]]), recoverPendingImportTransaction };
}
