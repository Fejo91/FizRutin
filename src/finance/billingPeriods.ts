import type { Task } from '../../App';
import { dateHint, parseMonthDay } from '../dates';
import { getTaskOccurrenceKey, initializePayment, isOccurrenceDeleted, isOccurrencePaid, plannedForMonth } from './occurrences';
import { validTaskDates } from './taskValidation';

type Draft = { start: string; end: string; amount: string };
export function periodDraft(t: Task, year: number): Draft {
  function date(y: number, m: number, d?: number) {
    return y+'-'+String(m+1).padStart(2,'0')+(d === undefined ? '' : '-'+String(d).padStart(2,'0'));
  }
  const startYear = t.dueYear ?? year;
  return {
    start: date(startYear, t.dueMonth, t.dueDay),
    end: t.endDueMonth === undefined ? '' : date(t.endDueYear ?? startYear, t.endDueMonth, t.endDueDay),
    amount: String(t.amount ?? ''),
  };
}

function span(t: Task, year: number) {
  const startYear = t.dueYear ?? year;
  return {
    start: startYear * 12 + t.dueMonth,
    end: (t.endDueYear ?? startYear) * 12 + (t.endDueMonth ?? t.dueMonth),
  };
}
const keyAt = (t: Task, i: number) => getTaskOccurrenceKey(t, Math.floor(i/12), i%12);

// A naptár és a kimutatás egész hónapokat rendel a gyermekhez akkor is,
// ha egy időszak csak a hónap néhány napját fedi le.
export function overlappingPeriod(root: Task, children: Task[], candidate: Task, year: number) {
  const range = span(candidate, year);
  for (const other of children) {
    if (other.id === candidate.id || other.parentTaskId !== root.id || other.itemType === 'reminder') continue;
    const { start, end } = span(other, root.dueYear ?? year);
    for (let i = Math.max(start, range.start); i <= Math.min(end, range.end); i++) {
      if (!isOccurrenceDeleted(other, keyAt(other, i)) && !isOccurrenceDeleted(candidate, keyAt(candidate, i))) {
        return other;
      }
    }
  }
  // Az alapdíj terve helyett elszámolható az időszak, ténylegesen
  // befizetett hónapot viszont ne takarjon el egy új gyermek.
  for (let i = range.start; i <= range.end; i++) {
    if (!isOccurrenceDeleted(candidate, keyAt(candidate,i)) &&
        isOccurrencePaid(root,keyAt(root,i),Math.floor(i/12),i%12)) return root;
  }
}

// Csak az egyben felvett, azóta változatlan elszámolás osztható újra.
// Ha egy hónapot külön módosítottak, a pontos összeg és időpont érintetlen.
function originalSettlement(t: Task, year: number) {
  const {start,end} = span(t,year);
  const stamp = t.paidAtByOccurrence?.[keyAt(t,start)];
  if (!stamp || Object.keys(t.deletedOccurrences ?? {}).length) return;
  for (const map of [t.paidAmounts,t.paidAtByOccurrence,t.paidByMonth,t.paidByOccurrence]) {
    if (Object.keys(map ?? {}).length !== end-start+1) return;
  }
  for (let i=start; i<=end; i++) {
    const key = keyAt(t,i);
    if (!t.paidByOccurrence?.[key] || !t.paidByMonth?.[key.slice(0,7)] ||
        t.paidAtByOccurrence?.[key] !== stamp ||
        t.paidAmounts?.[key] !== Math.round(plannedForMonth(t,Math.floor(i/12),i%12))) return;
  }
  return stamp;
}

type PeriodResult = {error: string; conflict?: Task} | {period: Task; redistributed: boolean};

export function preparePeriod(root: Task, children: Task[], draft: Draft, editing: Task | undefined,
  id: string, paidAt: string, year: number): PeriodResult {
  if (root.parentTaskId || root.itemType === 'reminder' || root.recurrence !== 'havi') {
    return {error:'Elszámolási időszak csak havi kiadáshoz adható.'};
  }
  if (editing && (editing.parentTaskId !== root.id || !children.includes(editing))) {
    return {error:'A kiválasztott időszak már megváltozott. Nyisd meg újra.'};
  }
  if (!editing && (id === root.id || children.some(child => child.id === id))) {
    return {error:'Az azonosító már foglalt. Próbáld meg újra a mentést.'};
  }
  const start = parseMonthDay(draft.start);
  const end = draft.end.trim() ? parseMonthDay(draft.end) : start;
  if (!start || !end) return {error:(!start ? 'Kezdés: ' : 'Befejezés: ')+dateHint};
  const amount = draft.amount.trim() ? Number(draft.amount) : editing?.amount ?? root.amount ?? 0;
  if (!Number.isFinite(amount) || amount < 0) return {error:'Az összeg csak nulla vagy pozitív szám lehet.'};
  const candidate: Task = {
    ...editing,
    id: editing?.id ?? id, parentTaskId: root.id, title: root.title, note: root.note,
    itemType:'payment', paymentType:root.paymentType, autoRenew:root.autoRenew, amount,
    ...start, endDueYear:end.dueYear, endDueMonth:end.dueMonth, endDueDay:end.dueDay,
    billingPeriodLabel:undefined, paid:false,
  };
  if (!validTaskDates(candidate)) return {error:'A záró dátum nem lehet korábbi, mint a kezdő dátum.'};
  const range = span(candidate,year);
  candidate.monthlyAmount = Math.round(amount / (range.end-range.start+1));
  const conflict = overlappingPeriod(root, children, candidate, year);
  if (conflict) return {error: conflict === root
    ? 'Az alaptételhez már tartozik befizetés ebben az időszakban. Ellenőrizd a naptárban.'
    : 'Az időszak legalább egy hónapját már lefedi egy másik elszámolás.', conflict};
  if (!editing) return {period:initializePayment(candidate,true,paidAt,year), redistributed:false};
  const stamp = originalSettlement(editing,root.dueYear ?? year);
  if (stamp) return {period:initializePayment(candidate,true,stamp,year), redistributed:true};

  // A külön rögzített, visszavont és törölt hónapok kulcsai sem
  // maradhatnak a javított időszakon kívül vagy más nap alatt.
  const paidAmounts = { ...editing.paidAmounts };
  for (const map of [editing.paidByMonth, editing.paidByOccurrence, editing.paidAmounts,
    editing.paidAtByOccurrence, editing.deletedOccurrences]) {
    for (const key of Object.keys(map ?? {})) {
      const y = Number(key.slice(0,4)), m = Number(key.slice(5,7))-1, index = y*12+m;
      if (index < range.start || index > range.end || (key.length===10 && key!==keyAt(candidate,index))) {
        return {error:'A módosítás külön rögzített vagy törölt alkalmat érintene. A korábbi hónapokat és a határnapot hagyd meg.'};
      }
      const day = keyAt(editing,index);
      if (isOccurrencePaid(editing,day,y,m) && paidAmounts[day]===undefined && paidAmounts[day.slice(0,7)]===undefined) {
        paidAmounts[day] = plannedForMonth(editing,y,m);
      }
    }
  }
  return {period:{...candidate,paidAmounts},redistributed:false};
}
