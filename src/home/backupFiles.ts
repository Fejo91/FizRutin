import { beforeRestoreKey } from './backupPolicy';
import { checkBackupSize, readBackupJSON, streamBackup } from './backupStream';

// Az Expo File felületének itt használt része; nem igényel natív modult
// a teleírt lemez, a rövid írás és a sérült fájlok teszteléséhez.
type FileRef = {
  readonly exists:boolean;
  readonly size:number;
  create(options:{overwrite:boolean}):void;
  delete():void;
  open():{writeBytes(part:Uint8Array):void; readBytes(count:number):Uint8Array; close():void};
};
type RecoveryFiles = (slot:0|1)=>FileRef;

// Az ellenőrző összeg csak a véletlen sérülés felismerésére szolgál.
function digest(sum:number, block:Uint8Array) {
  for (let i=0;i<block.length;i++) sum=Math.imul(sum^block[i],16777619);
  return sum>>>0;
}

export async function writeBackupFile(file:FileRef, payload:object, free:number,
  {overwrite=false,stale,verify=false}:{overwrite?:boolean;stale?:()=>boolean;verify?:boolean}={}) {
  if (stale?.()) return null;
  // A SQLite-indexnek és a rendszernek is maradjon tartalék. Az utolsó
  // érvényes fájlt még helyhiány esetén sem áldozzuk fel szabad helyért.
  const budget=free-2*1024*1024;
  if (!(budget>0)) throw new Error('Tárhelyhiány a mentéshez.');
  file.create({overwrite});
  let done=false;
  try {
    const handle=file.open();
    let remaining=budget, sum=2166136261;
    try {
      const size=await streamBackup(payload,{stale,write:chunk=>{
        remaining-=chunk.byteLength;
        if (remaining<0) throw new Error('Tárhelyhiány a mentéshez.');
        if (verify) sum=digest(sum,chunk);
        handle.writeBytes(chunk);
      }});
      if (size===null) return null;
      if (file.size!==size) throw new Error('A mentés írása hiányos, ellenőrizd a tárhelyet.');
      done=true;
      return {size,sum};
    } finally { handle.close(); }
  } finally {
    if (!done) {
      try { file.delete(); } catch { /* A sikertelen, nem publikált fájl később felülírható. */ }
    }
  }
}

export async function readBackupFile(file:FileRef, expected?:{size:number;sum:number}) {
  if (!file.exists) throw new Error('A mentés fájlja hiányzik.');
  const size=file.size;
  checkBackupSize(size);
  if (expected && expected.size!==size) throw new Error('A másolat mérete megváltozott.');
  const handle=file.open();
  let sum=2166136261;
  try {
    const value=await readBackupJSON(size,count=>{
      const block=handle.readBytes(count);
      if (expected) sum=digest(sum,block);
      return block;
    });
    if (file.size!==size || (expected && expected.sum!==sum)) throw new Error('A másolat tartalma sérült.');
    return value;
  } finally { handle.close(); }
}

const pointerPrefix='file-v1:';
function pointer(raw:string|null) {
  if (!raw?.startsWith(pointerPrefix)) return null;
  const match=/^file-v1:([01]):(\d{1,8}):(\d{1,10})$/.exec(raw);
  if (!match) throw new Error('Sérült helyreállítási hivatkozás.');
  return {slot:match[1]==='0'?0 as const:1 as const,size:Number(match[2]),sum:Number(match[3])};
}

// Az aktuális másolatot a régi DB-index jelöli ki. Csak a másik rekeszt
// írjuk, majd visszaolvassuk, ellenőrizzük és a TELJES importtal együtt
// cseréljük az indexet. Fájlnevet soha nem fogadunk el mentésből.
export async function prepareRecovery(payload:object, validate:(saved:unknown)=>void,
  native?:{previous:string|null;files:RecoveryFiles;free:number}):Promise<[string,string]> {
  if (!native) {
    const parts:string[]=[];
    const decoder=new TextDecoder('utf-8',{fatal:true});
    await streamBackup(payload,{write:chunk=>parts.push(decoder.decode(chunk,{stream:true}))});
    parts.push(decoder.decode());
    const raw=parts.join('');
    validate(JSON.parse(raw));
    return [beforeRestoreKey,raw];
  }
  const slot=pointer(native.previous)?.slot===0?1:0;
  const file=native.files(slot);
  const result=await writeBackupFile(file,payload,native.free,{overwrite:true,verify:true});
  if (!result) throw new Error('A másolat készítése megszakadt.');
  validate(await readBackupFile(file,result));
  return [beforeRestoreKey,pointerPrefix+slot+':'+result.size+':'+result.sum];
}

export async function readRecovery(raw:string|null, files:RecoveryFiles) {
  if (!raw) throw new Error('A korábbi másolat hiányzik.');
  const info=pointer(raw);
  // Régi visszaállítási másolatok és a web továbbra is közvetlen JSON-t használnak.
  const saved=info ? await readBackupFile(files(info.slot),info) : JSON.parse(raw);
  if (saved?.version!==10 && saved?.version!==11) throw new Error('A korábbi másolat verziója érvénytelen.');
  return saved;
}
