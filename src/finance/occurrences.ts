import type { Task } from '../../App';

export function toLocalDateKey(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function toMonthKey(year: number, month: number) {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

export function resolveOccurrenceDay(task: Task, year: number, month: number) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const baseDay = task.dueDay ?? 1;
  return Math.max(1, Math.min(baseDay, daysInMonth));
}

export function getTaskOccurrenceKey(task: Task, year: number, month: number) {
  return toLocalDateKey(year, month, resolveOccurrenceDay(task, year, month));
}

export function getTaskYear(task: Task, refDate: Date): number {
  // Ha az évet kifejezetten megadták, használd azt
  if (task.dueYear) return task.dueYear;

  const currentYear = refDate.getFullYear();
  const currentMonth = refDate.getMonth();
  // Tasks have no stored year; place them in the nearest occurrence within the rolling window.
  return task.dueMonth < currentMonth ? currentYear + 1 : currentYear;
}

export function getTaskOccurrenceDatesInMonth(task: Task, year: number, month: number): Date[] {
  const startYear = task.dueYear ?? year;
  const targetIdx = year * 12 + month;
  const startIdx = startYear * 12 + task.dueMonth;
  if (targetIdx < startIdx) return [];
  const endIdx = task.endDueMonth === undefined
    ? undefined
    : (task.endDueYear ?? startYear) * 12 + task.endDueMonth;
  if (endIdx !== undefined && targetIdx > endIdx) return [];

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

  if (!task.recurrence) {
    if (endIdx === undefined && targetIdx !== startIdx) return [];
  } else {
    const step = task.recurrence === 'havi' ? 1 : task.recurrence === 'negyedéves' ? 3 : task.recurrence === 'féléves' ? 6 : 12;
    if ((targetIdx - startIdx) % step !== 0) return [];
  }

  const day = resolveOccurrenceDay(task, year, month);
  // Az elszámolási időszak minden érintett hónaphoz saját részletet és
  // fizetési kulcsot kap, a záró hónap töredékére is (pl. 01.15–02.10).
  const isPeriod = task.monthlyAmount !== undefined || (!!task.parentTaskId && !task.recurrence);
  if (!isPeriod && targetIdx === endIdx && task.endDueDay !== undefined && day > task.endDueDay) return [];
  return [new Date(year, month, day)];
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

type BillVisitor = (task: Task, date: Date, key: string, planned: number, paid: number | undefined) => void;

// A havi összesítő és a többéves statisztika ugyanazokat az előfordulásokat
// számolja. A láthatósági időszak, emlékeztető és fizetési idő nem esedékesség.
export function forEachBillOccurrence(
  tasks: Task[], firstMonth: number, lastMonth: number, reference: Date, visit: BillVisitor
) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const childrenByParentId = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parentTaskId) continue;
    const children = childrenByParentId.get(task.parentTaskId);
    if (children) children.push(task);
    else childrenByParentId.set(task.parentTaskId, [task]);
  }
  for (const source of tasks) {
    if (source.itemType === 'reminder') continue;
    const parent = source.parentTaskId ? byId.get(source.parentTaskId) : undefined;
    if (source.parentTaskId && (!parent || parent.itemType === 'reminder')) continue;
    const task = source.dueYear === undefined
      ? { ...source, dueYear: parent?.dueYear ?? getTaskYear(source, reference) } : source;
    const startYear = task.dueYear ?? reference.getFullYear();
    const start = startYear * 12 + task.dueMonth;
    const end = task.endDueMonth !== undefined
      ? (task.endDueYear ?? startYear) * 12 + task.endDueMonth
      : task.recurrence ? lastMonth : start;
    const children = childrenByParentId.get(task.id);
    for (let i = Math.max(start, firstMonth); i <= Math.min(end, lastMonth); i++) {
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
  const monthKey = toMonthKey(year, month);
  return (
    task.paidByOccurrence?.[occurrenceKey] ??
    task.paidByMonth?.[occurrenceKey] ??
    task.paidByMonth?.[monthKey] ??
    false
  );
}

export function getOccurrencePaidAmount(task: Task, occurrenceKey: string, year: number, month: number) {
  if (isOccurrenceDeleted(task, occurrenceKey)) return undefined;
  const monthKey = toMonthKey(year, month);
  return task.paidAmounts?.[occurrenceKey] ?? task.paidAmounts?.[monthKey];
}

export function parseIsoDateStrict(value?: string): Date | null {
  if (!value || typeof value !== 'string') return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if ([year, month, day].some((n) => Number.isNaN(n))) return null;
  if (month < 1 || month > 12) return null;
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day < 1 || day > daysInMonth) return null;
  return new Date(year, month - 1, day);
}
