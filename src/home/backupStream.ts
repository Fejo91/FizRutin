// Az eddigi 20 millió UTF-16 kódegység UTF-8-ban legfeljebb 60 MB.
// Ennyi egy korábbi mentést és az 50 MiB-os Android-adatbázis tartalmát
// is lefedi. A fájlkorlát nem azonos a helyi adatbázis szabad helyével!
export const MAX_BACKUP_BYTES = 60_000_000;
export const BACKUP_WARNING_BYTES = 20_000_000;
const chunkChars = 32_768;
const timeSlice = 6;

export function checkBackupSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Ismeretlen mentésméret.');
  if (size > MAX_BACKUP_BYTES) throw new Error('A mentés túl nagy. Egy JSON-fájl legfeljebb 60 MB lehet.');
}

export function formatBackupSize(bytes:number) {
  return bytes < 1_000_000 ? Math.ceil(bytes/1000)+' kB' : (bytes/1_000_000).toFixed(2).replace('.',',')+' MB';
}

// A FizRutin egyszerű JSON-objektumokat használ. A hosszú tömbökön belül
// mindig ugyanaz a JSON.stringify kódolja a sorokat, mint a korábbi exportnál.
// A listaelemeket nem másoljuk át egy teljes második adathalmazba.
function* jsonParts(value: unknown): Generator<string> {
  if (Array.isArray(value)) {
    yield '[';
    for (let i=0; i<value.length; i+=32) {
      yield (i?',':'') + JSON.stringify(value.slice(i,i+32)).slice(1,-1);
    }
    yield ']';
  } else if (value !== null && typeof value === 'object') {
    let first = true;
    yield '{';
    for (const [k,v] of Object.entries(value)) {
      if (v === undefined) continue;
      yield (first ? '' : ',') + JSON.stringify(k) + ':';
      first = false;
      yield* jsonParts(v);
    }
    yield '}';
  } else {
    yield JSON.stringify(value);
  }
}

function* chunks(payload:object) {
  let text = '';
  for (const fragment of jsonParts(payload)) {
    text += fragment;
    while (text.length >= chunkChars) {
      // Egy karakter két kódegysége ne kerüljön külön UTF-8 kódolásba.
      const last = text.charCodeAt(chunkChars-1);
      const end = last >= 0xd800 && last <= 0xdbff ? chunkChars-1 : chunkChars;
      yield text.slice(0,end);
      text = text.slice(end);
    }
  }
  if (text) yield text;
}

type Options = {
  write?: (chunk:Uint8Array<ArrayBuffer>) => void;
  stale?: () => boolean;
  pause?: () => Promise<void>;
  measureOnly?: boolean;
};
const pauseForUI = () => new Promise<void>(resolve=>setTimeout(resolve,0));

// Nem minden korábbi Android JS-futtatókörnyezet tartalmaz TextEncodert.
// Az egy darabra jutó legnagyobb tömb is csak 96 KiB.
function fallbackUTF8(text:string) {
  const bytes=new Uint8Array(text.length*3);
  let j=0;
  for (let i=0;i<text.length;i++) {
    let c=text.codePointAt(i)!;
    if (c>=0xd800 && c<=0xdfff) c=0xfffd;
    if (c<128) bytes[j++]=c;
    else {
      if (c<2048) bytes[j++]=192|(c>>6);
      else {
        if (c<65536) bytes[j++]=224|(c>>12);
        else {
          i++;
          bytes[j++]=240|(c>>18);
          bytes[j++]=128|((c>>12)&63);
        }
        bytes[j++]=128|((c>>6)&63);
      }
      bytes[j++]=128|(c&63);
    }
  }
  return bytes.slice(0,j);
}

// A böngésző és a natív fájl ugyanazokat a bájtokat kapja. A méretmérés
// túllépés esetén is a teljes méretet jelzi, fájlírás viszont leáll.
export async function streamBackup(payload:object, {write,stale,pause=pauseForUI,measureOnly}:Options={}) {
  const encoder = typeof TextEncoder==='undefined' ? {encode:fallbackUTF8} : new TextEncoder();
  let bytes = 0, start = performance.now();
  for (const text of chunks(payload)) {
    if (stale?.()) return null;
    const part = encoder.encode(text);
    bytes += part.byteLength;
    if (!measureOnly) checkBackupSize(bytes);
    write?.(part);
    if (performance.now()-start >= timeSlice) {
      await pause();
      start = performance.now();
    }
  }
  return stale?.() ? null : bytes;
}

// Az első szintű tömbök (napló, mozgások, tételek…) több tíz MB-osak
// lehetnek. Nem építünk belőlük előbb egyetlen UTF-16 szöveget is. Csak
// elemek KÖZÖTT vágunk; az elemeket és a teljes keretet a JSON.parse
// ellenőrzi. A keretben minden tömb helyére a saját sorszáma kerül [n]
// alakban, így az ismétlődő vagy számmal kezdődő kulcsok sem cserélnek
// össze tömböket. Értéket / adattípust itt nem normalizálunk.
function largeJSON() {
  const arrays:unknown[][]=[];
  const frame:string[]=[];
  let depth=0, string=false, escaped=false, pending='', split=false;
  const broken=()=>new SyntaxError('Hiányos vagy hibás JSON-tömb.');
  function flush(final:boolean) {
    const batch=JSON.parse('['+pending+']');
    if ((!final || split) && !batch.length) throw broken();
    const target=arrays[arrays.length-1];
    for (const row of batch) target.push(row);
    pending='';
    split=!final;
  }
  function append(text:string) {
    let start=0;
    for (let i=0;i<text.length;i++) {
      const code=text.charCodeAt(i);
      if (escaped) {escaped=false;continue;}
      if (code===34) {string=!string;continue;} // "
      if (string) {escaped=code===92;continue;} // \
      if (!depth) {
        if (code!==91) continue; // [
        frame.push(text.slice(start,i),'['+arrays.length+']');
        arrays.push([]);
        start=i+1;
        depth=1;
      } else if (code===91 || code===123) { // [ {
        depth++;
      } else if (code===93 || code===125) { // ] }
        if (--depth===0) {
          if (code!==93) throw broken();
          pending+=text.slice(start,i);
          flush(true);
          start=i+1;
        }
      } else if (code===44 && depth===1 && pending.length+i-start>=131_072) { // ,
        pending+=text.slice(start,i);
        flush(false);
        start=i+1;
      }
    }
    if (depth) pending+=text.slice(start);
    else frame.push(text.slice(start));
  }
  function finish() {
    if (depth || string) throw broken();
    return JSON.parse(frame.join(''),(_key,v)=>Array.isArray(v)?arrays[v[0]]:v);
  }
  return {append,finish};
}

// A natív hídon csak korlátozott méretű bájtrészletek mennek át,
// base64-köztes másolat nélkül.
export async function readBackupJSON(size:number, read:(count:number)=>Uint8Array|Promise<Uint8Array>) {
  checkBackupSize(size);
  const decoder = new TextDecoder('utf-8',{fatal:true});
  const parts:string[] = [];
  const large=size>=2_000_000 ? largeJSON() : null;
  let start = performance.now();
  for (let offset=0;offset<size;) {
    const count=Math.min(65_536,size-offset);
    const chunk=await read(count);
    if (chunk.byteLength!==count) throw new Error('A mentés hiányos vagy olvasás közben megváltozott.');
    offset+=count;
    let part:string;
    try { part=decoder.decode(chunk,{stream:offset<size}); }
    catch { throw new Error('A mentés sérült vagy nem UTF-8 kódolású.'); }
    if (large) large.append(part); else parts.push(part);
    if (performance.now()-start >= timeSlice) {
      await pauseForUI();
      start = performance.now();
    }
  }
  return large ? large.finish() : JSON.parse(parts.join(''));
}

// A fájlok forgatása, a kézi export és a visszaállítás közös sorban fut.
// A hívó kapja a hibát, de ettől a következő kísérlet még végrehajtható.
let pending = Promise.resolve();
export function queueBackup<T>(work:()=>Promise<T>) {
  const result = pending.then(work);
  pending = result.then(()=>undefined,()=>undefined);
  return result;
}
