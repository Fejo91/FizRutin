import type { Task } from '../../App';
import {
  getCoveringPeriodChildren, getOccurrencePaidAmount, getTaskOccurrenceDatesInMonth, getTaskYear,
  isOccurrenceDeleted, isOccurrencePaid, plannedForMonth, toLocalDateKey,
} from './occurrences';

type AnnualYear = (task: Task, year: number, month: number, reference: Date) => number | null;

export type CalendarOccurrence = Task & {
  occurrenceYear: number;
  occurrenceMonth: number;
  occurrenceKey: string;
  isPreview: boolean;
  displayAmount: number;
};

// A kártya helye és az esedékesség nem feltétlenül egyezik meg. Az azonosító,
// a rendezés, a visszavonás és a törlés mindig ugyanarra az alkalomra mutat.
export function calendarOccurrences(
  source: Task, year: number, month: number, today: Date, annualYear: AnnualYear, children?: Task[]
): CalendarOccurrence[] {
  const task = source.dueYear === undefined ? { ...source, dueYear: getTaskYear(source, today) } : source;
  if (children && getCoveringPeriodChildren(children, task, year, month).length) return [];
  let occurrenceYear = year;
  let occurrenceMonth = month;
  if (task.recurrence === 'éves') {
    const dueYear = annualYear(task, year, month, today);
    if (dueYear === null) return [];
    occurrenceYear = dueYear;
    occurrenceMonth = task.dueMonth;
  } else if (task.recurrence === 'negyedéves' || task.recurrence === 'féléves') {
    const step = task.recurrence === 'negyedéves' ? 3 : 6;
    const current = year * 12 + month;
    const start = getTaskYear(task, today) * 12 + task.dueMonth;
    if (current < start) return [];
    const due = current - (current - start) % step;
    occurrenceYear = Math.floor(due / 12);
    occurrenceMonth = due % 12;
  }

  const isPreview = occurrenceMonth !== month || occurrenceYear !== year;
  const items: CalendarOccurrence[] = [];
  for (const date of getTaskOccurrenceDatesInMonth(task, occurrenceYear, occurrenceMonth)) {
    const occurrenceKey = toLocalDateKey(occurrenceYear, occurrenceMonth, date.getDate());
    if (isOccurrenceDeleted(task, occurrenceKey)) continue;
    const paid = isOccurrencePaid(task, occurrenceKey, occurrenceYear, occurrenceMonth);
    if (isPreview && paid) continue;
    const amount = paid ? getOccurrencePaidAmount(task, occurrenceKey, occurrenceYear, occurrenceMonth) : undefined;
    items.push({
      ...task, occurrenceYear, occurrenceMonth, occurrenceKey, paid, isPreview,
      dueDay: task.dueDay === undefined && task.recurrence !== 'napi' && task.recurrence !== 'heti'
        ? undefined : date.getDate(),
      displayAmount: amount ?? plannedForMonth(task, occurrenceYear, occurrenceMonth),
    });
  }
  return items;
}

export function calendarBillTotals(items: CalendarOccurrence[]) {
  const totals = { utilities: 0, subscriptions: 0, other: 0, total: 0 };
  for (const item of items) {
    if (item.isPreview || item.itemType === 'reminder') continue;
    if (item.paymentType === 'rezsi') totals.utilities += item.displayAmount;
    else if (item.paymentType === 'előfizetés') totals.subscriptions += item.displayAmount;
    else totals.other += item.displayAmount;
    totals.total += item.displayAmount;
  }
  return totals;
}
