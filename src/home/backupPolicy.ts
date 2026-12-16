export const beforeRestoreKey = '@fizrutin/before-restore';
export const externalKey = '@fizrutin/confirmed-external-export';
export const fingerprintKey = '@fizrutin/automatic-fingerprint';

export function needsExternalCopy(confirmed:string|null, now=Date.now()) {
  const date = confirmed ? Date.parse(confirmed) : NaN;
  return !Number.isFinite(date) || date > now || now-date >= 90*86400000;
}

// Nem a megosztó bezárása, hanem a felhasználó által ellenőrzött fájl
// létrehozási ideje számít. Egy régi fájl igazolása nem teszi azt frissebbé.
export async function confirmExternalCopy(fileDate:string, save:(key:string,value:string)=>Promise<void>) {
  if (!Number.isFinite(Date.parse(fileDate)) || Date.parse(fileDate)>Date.now()) throw new Error('Érvénytelen exportidő.');
  await save(externalKey,fileDate);
  return fileDate;
}

export function recoveryEntry(payload:unknown, validate:(value:unknown)=>void, maxLength:number): [string,string] {
  const raw = JSON.stringify(payload);
  if (!raw || raw.length>maxLength) throw new Error('A helyreállítási másolat túl nagy.');
  validate(JSON.parse(raw));
  return [beforeRestoreKey,raw];
}

export function alreadyBackedUp(signature:string|null, last:string|null, exists:boolean, healthy:boolean) {
  return exists && healthy && !!signature && signature===last;
}
