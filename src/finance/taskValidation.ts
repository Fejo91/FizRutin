import type { Task } from '../../App';
import { validParts, validYear, isValidDateKey } from '../dates';

export function validTaskDates(t: Partial<Task>): boolean {
  // Év nélküli régi szabálynál február 29. is lehetséges, konkrét évnél
  // viszont a felvitelkor és a visszaolvasáskor is valódi napot várunk.
  const y=t.dueYear===undefined ? 2000 : t.dueYear;
  const m=t.dueMonth;
  if (typeof m!=='number' || t.dueDay===null || !validParts(y,m+1,t.dueDay??1)) return false;
  if (t.endDueMonth===undefined) {
    if (t.endDueYear!==undefined || t.endDueDay!==undefined) return false;
  } else {
    const endYear=t.endDueYear===undefined ? y : t.endDueYear;
    if (typeof t.endDueMonth!=='number' || t.endDueDay===null ||
        !validParts(endYear,t.endDueMonth+1,t.endDueDay??1)) return false;
    const start=(y*12+m)*32+(t.dueDay??1);
    const end=(endYear*12+t.endDueMonth)*32+(t.endDueDay??31);
    if (end<start && (t.dueYear!==undefined || t.endDueYear===undefined)) return false;
  }
  const {coverageStartDate:a,coverageEndDate:b}=t;
  if (a===undefined && b===undefined) return t.coverageType!=='period';
  return isValidDateKey(a) && isValidDateKey(b) && a<=b;
}

// Korábbi kiadásokban a 31-i havi határnapból rövid hónapban akár
// „02-31” kulcs is készülhetett. Csak az egyértelmű megfeleltetés biztonságos.
export function normalizeOccurrenceKeys(t: Partial<Task>, copies: Record<string,unknown>[]) {
  for (const map of copies) {
    for (const key of Object.keys(map)) {
      if (isValidDateKey(key.length===7 ? key+'-01' : key)) continue;
      const month=key.slice(0,7);
      if (!/^\d{4}-\d\d-\d\d$/.test(key) || !isValidDateKey(month+'-01') ||
          !t.recurrence || t.recurrence==='napi' || t.recurrence==='heti' ||
          Number(key.slice(8))!==t.dueDay || !t.dueDay || t.dueDay>31 || t.dueDay<29) return false;
      const actual=month+'-'+new Date(Date.UTC(Number(key.slice(0,4)),Number(key.slice(5,7)),0)).getUTCDate();
      if (actual in map && map[actual]!==map[key]) return false;
      map[actual]=map[key];
      delete map[key];
    }
  }
  return true;
}

export function assertTaskLinks(tasks: Task[]) {
  const roots = new Set(tasks.filter(t=>t.parentTaskId===undefined).map(t=>t.id));
  const broken = tasks.find(t=>t.parentTaskId!==undefined && !roots.has(t.parentTaskId));
  if (broken) throw new Error('Hibás kapcsolat: a(z) „'+broken.title+'” szülőtétele nem található.');
}

export type YearProblem = {index:number; title:string; year:number; field:'dueYear'|'endDueYear'};
type Normalize = (input:unknown)=>Task|null;

// Csak egyetlen, pontosan azonosítható hibás év javítható itt. A többi
// rekordot változatlanul hagyjuk, és csak teljes ellenőrzés után írunk.
export function yearProblem(rows:unknown[],normalize:Normalize):YearProblem|undefined {
  let issue:YearProblem|undefined;
  for (const [index,row] of rows.entries()) {
    if (normalize(row)) continue;
    if (issue || !row || typeof row!=='object' || Array.isArray(row)) return;
    const task=row as Task;
    if (typeof task.title!=='string' || !task.title.trim()) return;
    const invalid=(['dueYear','endDueYear'] as const).filter(k=>task[k]!==undefined && !validYear(task[k]));
    if (invalid.length!==1) return;
    const field=invalid[0], year=task[field]!;
    if (!Number.isInteger(year) || year<0) return;
    issue={index,title:task.title,field,year};
  }
  return issue;
}

export function repairYear(raw:string,issue:YearProblem,replacement:number,normalize:Normalize) {
  if (!validYear(replacement)) throw new Error('Az új év 1900 és 9999 közötti egész szám legyen.');
  const rows=JSON.parse(raw);
  if (!Array.isArray(rows) || rows[issue.index]?.[issue.field]!==issue.year ||
      rows[issue.index]?.title!==issue.title) throw new Error('A tétellista időközben megváltozott.');
  const target=rows[issue.index];
  target[issue.field]=replacement;
  // A régi kijelzési címke az elírt évet is tartalmazhatja. A naptár a
  // javított dátumokból elő tudja állítani, felhasználói szöveghez ne nyúljunk.
  if (typeof target.billingPeriodLabel==='string' && target.billingPeriodLabel.startsWith('Elszámolási időszak:') &&
      target.billingPeriodLabel.includes(String(issue.year))) delete target.billingPeriodLabel;
  for (const name of ['paidByMonth','paidByOccurrence','paidAmounts','paidAtByOccurrence','deletedOccurrences']) {
    const map=target[name];
    if (!map || typeof map!=='object' || Array.isArray(map)) continue;
    for (const key of Object.keys(map)) {
      if (!/^\d{1,4}-/.test(key) || Number(key.split('-')[0])!==issue.year) continue;
      const next=replacement+key.slice(key.indexOf('-'));
      if (next in map) throw new Error('A javított dátum ütközik egy meglévő előzménnyel.');
      map[next]=map[key];
      delete map[key];
    }
  }
  const normalized=rows.map(normalize);
  if (normalized.some(t=>!t) || new Set(normalized.map(t=>t?.id)).size!==rows.length) {
    throw new Error('A javított dátum, a dátumsorrend vagy más adat hibás. Semmit sem változtattunk meg.');
  }
  assertTaskLinks(normalized as Task[]);
  return JSON.stringify(rows);
}
