// A naptári nap időzóna nélküli adat. Ne engedjük, hogy a Date csendben
// átvigye pl. február 29-ét márciusra, vagy a 0–99 évszámot 19xx-re.
export const firstYear = 1900;
export const lastYear = 9999;
export const dateHint = 'Érvényes dátumot adj meg 1900 és 9999 között (ÉÉÉÉ-HH-NN).';

export function validYear(year: unknown): year is number {
  return typeof year === 'number' && Number.isInteger(year) && year >= firstYear && year <= lastYear;
}

export function validParts(year: number, month: number, day: number) {
  if (!validYear(year) || !Number.isInteger(month) || month<1 || month>12 || !Number.isInteger(day) || day<1) return false;
  const leap = year%4===0 && (year%100!==0 || year%400===0);
  return day <= (month===2 ? (leap?29:28) : [4,6,9,11].includes(month) ? 30 : 31);
}

export function isValidDateKey(value: unknown): value is string {
  return typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    validParts(Number(value.slice(0,4)),Number(value.slice(5,7)),Number(value.slice(8)));
}

export function validTimestamp(value: unknown): value is string {
  return typeof value==='string' && isValidDateKey(value.slice(0,10)) &&
    (value.length===10 || value[10]==='T' || value[10]===' ') && Number.isFinite(Date.parse(value));
}

export function parseIsoDateStrict(value?: string): Date | null {
  return isValidDateKey(value)
    ? new Date(Number(value.slice(0,4)),Number(value.slice(5,7))-1,Number(value.slice(8))) : null;
}

export function parseMonthDay(value:string): {dueMonth:number;dueDay?:number;dueYear?:number}|null {
  const parts = /^(\d{4})(?:[./-](\d{1,2})(?:[./-](\d{1,2}))?)?$/.exec(value.trim());
  if (!parts) return null;
  const year=Number(parts[1]), month=Number(parts[2]??1), day=Number(parts[3]??1);
  return validParts(year,month,day)
    ? {dueYear:year,dueMonth:month-1,dueDay:parts[3] ? day : undefined} : null;
}
