import type { Task } from '../../App';
import { lastYear, validYear } from '../dates';

export function toLocalDateKey(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function toMonthKey(year: number, month: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

export function resolveOccurrenceDay(task: Task, year: number, month: number) {
  const day = Math.max(1, task.dueDay ?? 1);
  return day <= 28 ? day : Math.min(day, new Date(year, month + 1, 0).getDate());
}

export function getTaskOccurrenceKey(task: Task, year: number, month: number) {
  return toLocalDateKey(year, month, resolveOccurrenceDay(task, year, month));
}

export function getTaskYear(task: Task, refDate: Date): number {
  // A régi, év nélküli tétel esedékességét ne toljuk át a következő
  // évre pusztán azért, mert az aktuális hónapban már elmaradása van.
  return task.dueYear ?? refDate.getFullYear();
}

// Záródátum önmagában nem keletkeztet havi fizetési kötelezettséget.
// A korábbi időszakos gyermekek között ismétlődés nélküli is van.
export function isBillingPeriod(task: Task) {
  return task.endDueMonth !== undefined && task.itemType !== 'reminder'
    && (!task.recurrence || task.recurrence === 'havi')
    && (!!task.parentTaskId || task.monthlyAmount !== undefined || task.paymentType === 'rezsi');
}

export function monthStep(task: Task) {
  if (!task.recurrence) return isBillingPeriod(task) ? 1 : 0;
  return task.recurrence === 'havi' ? 1 : task.recurrence === 'negyedéves' ? 3 : task.recurrence === 'féléves' ? 6 : 12;
}

export function lastOccurrenceMonth(task: Task, startYear: number) {
  if (!task.recurrence && !isBillingPeriod(task)) return startYear * 12 + task.dueMonth;
  if (task.endDueMonth === undefined) return lastYear * 12 + 11;
  return (task.endDueYear ?? startYear) * 12 + task.endDueMonth;
}

export function getTaskOccurrenceDatesInMonth(task: Task, year: number, month: number): Date[] {
  if (!validYear(year) || month < 0 || month > 11) return [];
  const startYear = task.dueYear ?? year;
  const targetIdx = year * 12 + month;
  const startIdx = startYear * 12 + task.dueMonth;
  if (targetIdx < startIdx) return [];
  const endIdx = lastOccurrenceMonth(task, startYear);
  if (targetIdx > endIdx) return [];

  if (task.recurrence === 'napi' || task.recurrence === 'heti') {
    const incrementDays = task.recurrence === 'napi' ? 1 : 7;
    const startDay = resolveOccurrenceDay(task, startYear, task.dueMonth);
    const first = new Date(startYear, task.dueMonth, startDay);
    if (targetIdx > startIdx) {
      // Naptári napok: a 23 és 25 órás napok nem tolják el a heti ismétlést.
      const elapsedDays = (Date.UTC(year, month, 1) - Date.UTC(startYear, task.dueMonth, startDay)) / 86_400_000;
      first.setDate(first.getDate() + Math.ceil(elapsedDays / incrementDays) * incrementDays);
    }
    const lastDay = new Date(year, month + 1, 0).getDate();
    const limit = endIdx === targetIdx ? Math.min(lastDay, task.endDueDay ?? lastDay) : lastDay;
    const occurrences: Date[] = [];
    for (let day = first.getDate(); day <= limit; day += incrementDays) {
      occurrences.push(new Date(year, month, day));
    }
    return occurrences;
  }

  const step = monthStep(task);
  if (step && (targetIdx - startIdx) % step !== 0) return [];

  const day = resolveOccurrenceDay(task, year, month);
  // Az elszámolási időszak minden érintett hónaphoz saját részletet és
  // fizetési kulcsot kap, a záró hónap töredékére is (pl. 01.15–02.10).
  // Egyszeri díjnál az utolsó előfordulás hónapja maga a kezdő hónap,
  // a megadott zárónap viszont akár egy másik évre is vonatkozhat.
  if ((task.endDueYear ?? startYear) === year && task.endDueMonth === month && task.endDueDay !== undefined &&
      day > task.endDueDay && !isBillingPeriod(task)) return [];
  return [new Date(year, month, day)];
}

export function getNextOccurrenceDate(task: Task, date: Date): Date | null {
  const year = date.getFullYear();
  if (task.recurrence === 'napi' || task.recurrence === 'heti') {
    const next = new Date(year, date.getMonth(), date.getDate() + (task.recurrence === 'napi' ? 1 : 7));
    if (!validYear(next.getFullYear())) return null;
    const end = lastOccurrenceMonth(task, task.dueYear ?? year);
    const index = next.getFullYear() * 12 + next.getMonth();
    return index > end || (index === end && next.getDate() > (task.endDueDay ?? 31)) ? null : next;
  }
  const step = monthStep(task);
  if (!step) return null;
  const index = year * 12 + date.getMonth() + step;
  return getTaskOccurrenceDatesInMonth(task, Math.floor(index / 12), index % 12)[0] ?? null;
}

export function indexTaskChildren(tasks: Task[]) {
  const childrenByParentId = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parentTaskId) continue;
    const children = childrenByParentId.get(task.parentTaskId);
    if (children) children.push(task);
    else childrenByParentId.set(task.parentTaskId, [task]);
  }
  return childrenByParentId;
}

export function getCoveringPeriodChildren(tasks: Task[], task: Task, year: number, month: number) {
  if (task.parentTaskId || task.itemType === 'reminder' || task.recurrence !== 'havi') return [];
  const targetIndex = year * 12 + month;
  return tasks.filter((child) => {
    if (child.parentTaskId !== task.id || child.endDueMonth === undefined || child.itemType === 'reminder') return false;
    const childStartYear = child.dueYear ?? task.dueYear ?? year;
    const childEndYear = child.endDueYear ?? childStartYear;
    const startIndex = childStartYear * 12 + child.dueMonth;
    const endIndex = childEndYear * 12 + child.endDueMonth;
    if (targetIndex < startIndex || targetIndex > endIndex) return false;
    return !isOccurrenceDeleted(child, getTaskOccurrenceKey(child, year, month));
  });
}

// Kerekített kumulált részletek különbsége: összegük a teljes összeg,
// nem lehet maradék- vagy negatív utolsó hónap kis összegeknél sem.
export function periodInstallment(total: number, months: number, index: number) {
  return Math.round(total * (index + 1) / months) - Math.round(total * index / months);
}

export function plannedForMonth(task: Task, year: number, month: number) {
  if (task.monthlyAmount === undefined) return task.amount ?? 0;
  if (task.amount === undefined || task.endDueMonth === undefined) return task.monthlyAmount;
  const startYear = task.dueYear ?? year;
  const start = startYear * 12 + task.dueMonth;
  const count = (task.endDueYear ?? startYear) * 12 + task.endDueMonth - start + 1;
  const index = year * 12 + month - start;
  // Importált, nem automatikusan szétosztott havi összeget ne írjunk át.
  if (index < 0 || index >= count || task.monthlyAmount !== Math.round(task.amount / count)) return task.monthlyAmount;
  return periodInstallment(task.amount, count, index);
}

// Csak új tétel felvételekor használjuk. A régi, ténylegesen rögzített
// részfizetéseket nem írjuk át az első részlet összege alapján.
export function initializePayment(task: Task, paid: boolean, paidAt: string, defaultYear: number): Task {
  const paidByMonth: Record<string, boolean> = {};
  const paidByOccurrence: Record<string, boolean> = {};
  const paidAmounts: Record<string, number> = {};
  const paidAtByOccurrence: Record<string, string> = {};
  const period = isBillingPeriod(task);
  if (paid && task.itemType !== 'reminder') {
    const startYear = task.dueYear ?? defaultYear;
    const first = startYear * 12 + task.dueMonth;
    const last = period ? lastOccurrenceMonth(task, startYear) : first;
    for (let i = first; i <= last; i++) {
      const year = Math.floor(i / 12), month = i % 12;
      const key = getTaskOccurrenceKey(task, year, month);
      if (task.recurrence !== 'napi' && task.recurrence !== 'heti') paidByMonth[toMonthKey(year, month)] = true;
      paidByOccurrence[key] = true;
      if (task.amount !== undefined || task.monthlyAmount !== undefined) paidAmounts[key] = Math.round(plannedForMonth(task, year, month));
      paidAtByOccurrence[key] = paidAt;
    }
  }
  return {...task, paid: paid && task.itemType !== 'reminder' && !task.recurrence && !period,
    paidByMonth, paidByOccurrence, paidAmounts, paidAtByOccurrence, deletedOccurrences: {}};
}

type BillVisitor = (task: Task, date: Date, key: string, planned: number, paid: number | undefined) => void;

// A havi összesítő és a többéves statisztika ugyanazokat az előfordulásokat
// számolja. A láthatósági időszak, emlékeztető és fizetési idő nem esedékesség.
export function forEachBillOccurrence(
  tasks: Task[], firstMonth: number, lastMonth: number, reference: Date, visit: BillVisitor,
  coverageHorizon?: (task: Task, lastMonth: number) => number
) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const childrenByParentId = indexTaskChildren(tasks);
  for (const source of tasks) {
    if (source.itemType === 'reminder') continue;
    const parent = source.parentTaskId ? byId.get(source.parentTaskId) : undefined;
    if (source.parentTaskId && (!parent || parent.itemType === 'reminder')) continue;
    const task = source.dueYear === undefined
      ? { ...source, dueYear: parent?.dueYear ?? getTaskYear(source, reference) } : source;
    const startYear = task.dueYear ?? reference.getFullYear();
    const start = startYear * 12 + task.dueMonth;
    const end = Math.min(lastOccurrenceMonth(task, startYear), coverageHorizon?.(task, lastMonth) ?? lastMonth);
    const children = childrenByParentId.get(task.id);
    for (let i = Math.max(start, firstMonth); i <= end; i++) {
      const year = Math.floor(i / 12);
      const month = i % 12;
      if (children && getCoveringPeriodChildren(children, task, year, month).length) continue;
      for (const date of getTaskOccurrenceDatesInMonth(task, year, month)) {
        const key = toLocalDateKey(year, month, date.getDate());
        if (isOccurrenceDeleted(task, key)) continue;
        const planned = plannedForMonth(task, year, month);
        const paid = isOccurrencePaid(task, key, year, month)
          ? getOccurrencePaidAmount(task, key, year, month) ?? planned : undefined;
        visit(task, date, key, planned, paid);
      }
    }
  }
}

export function calculateMonthlyBillSummary(tasks: Task[], year: number, month: number) {
  const summary = { planned: 0, paid: 0, remaining: 0 };
  const index = year * 12 + month;
  forEachBillOccurrence(tasks, index, index, new Date(year, month, 1), (_, _date, _key, planned, paid) => {
    summary.planned += planned;
    if (paid === undefined) summary.remaining += planned;
    else summary.paid += paid;
  });
  return summary;
}

export function isOccurrenceDeleted(task: Task, occurrenceKey: string) {
  return task.deletedOccurrences?.[occurrenceKey] === true;
}

export function isOccurrencePaid(task: Task, occurrenceKey: string, year: number, month: number) {
  if (isOccurrenceDeleted(task, occurrenceKey)) return false;
  return task.paidByOccurrence?.[occurrenceKey] ??
    task.paidByMonth?.[occurrenceKey] ??
    task.paidByMonth?.[toMonthKey(year, month)] ??
    false;
}

export function getOccurrencePaidAmount(task: Task, occurrenceKey: string, year: number, month: number) {
  if (isOccurrenceDeleted(task, occurrenceKey)) return undefined;
  const monthKey = toMonthKey(year, month);
  return task.paidAmounts?.[occurrenceKey] ?? task.paidAmounts?.[monthKey];
}

export { parseIsoDateStrict } from '../dates';
