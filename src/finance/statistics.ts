import type { Task } from '../../App';
import { firstYear, lastYear } from '../dates';
import type { Expense, ShoppingItem } from '../home/types';
import { forEachBillOccurrence, isOccurrenceDeleted, parseIsoDateStrict, resolveOccurrenceDay, toMonthKey } from './occurrences';

export type StatisticsBasis = 'dueDate' | 'coveragePeriod';

// Ismétlődő díjnál a megadott fedezeti időszak az első előforduláshoz
// tartozik, nem kell minden későbbi befizetést az első évbe visszakönyvelni.
function shiftCoverage(date: Date, task: Task, occurrence: Date, isEnd: boolean) {
  if (!task.recurrence || task.dueYear === undefined) return date;
  if (task.recurrence === 'napi' || task.recurrence === 'heti') {
    const start = Date.UTC(task.dueYear, task.dueMonth, resolveOccurrenceDay(task, task.dueYear, task.dueMonth));
    const current = Date.UTC(occurrence.getFullYear(), occurrence.getMonth(), occurrence.getDate());
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + (current - start) / 86_400_000);
  }
  const offset = (occurrence.getFullYear() - task.dueYear) * 12 + occurrence.getMonth() - task.dueMonth;
  if (!offset) return date;
  const monthEnd = new Date(date.getFullYear(), date.getMonth() + offset + 1, 0);
  if (isEnd && date.getDate() === new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()) return monthEnd;
  monthEnd.setDate(Math.min(date.getDate(), monthEnd.getDate()));
  return monthEnd;
}

// Az esedékesség távolabb lehet, mint a lefedett időszak. Csak az adott
// tétel tényleges eltolásával bővítjük a számítást, nem minden díjjal.
function coverageHorizon(task: Task, lastMonth: number) {
  if (task.coverageType !== 'period' || task.dueYear === undefined ||
      !task.allocationMode || task.allocationMode === 'dueDateOnly') return lastMonth;
  const start = parseIsoDateStrict(task.coverageStartDate);
  if (!start) return lastMonth;
  const due = task.dueYear * 12 + task.dueMonth;
  const first = start.getFullYear() * 12 + start.getMonth();
  if (due < first) return lastMonth;
  if (task.recurrence === 'napi' || task.recurrence === 'heti') {
    // Ezeknél napokkal tolódik az időszak, így hónapvégekor a naptári
    // hónapkülönbségnél eggyel több vagy kevesebb hónap is érintett lehet.
    const offset = Date.UTC(task.dueYear, task.dueMonth, resolveOccurrenceDay(task, task.dueYear, task.dueMonth))
      - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const limit = new Date(Date.UTC(Math.floor(lastMonth / 12), lastMonth % 12 + 1, 0) + Math.max(0, offset));
    return Math.min(lastYear * 12 + 11, limit.getUTCFullYear() * 12 + limit.getUTCMonth());
  }
  return Math.min(lastYear * 12 + 11, lastMonth + due - first);
}

function createDueDateAllocation(occurrenceDate: Date, amount: number): Record<string, number> {
  const key = toMonthKey(occurrenceDate.getFullYear(), occurrenceDate.getMonth());
  return { [key]: Math.round(amount) };
}

export function createCoverageAllocation(
  task: Task,
  occurrenceDate: Date,
  amount: number
): Record<string, number> {
  const roundedAmount = Math.round(amount);
  if (task.coverageType !== 'period') {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }

  const mode = task.allocationMode ?? 'dueDateOnly';
  const baseStart = parseIsoDateStrict(task.coverageStartDate);
  const baseEnd = parseIsoDateStrict(task.coverageEndDate);
  if (mode === 'dueDateOnly' || !baseStart || !baseEnd || baseEnd < baseStart) {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }
  const start = shiftCoverage(baseStart, task, occurrenceDate, false);
  const end = shiftCoverage(baseEnd, task, occurrenceDate, true);

  const monthSegments: Array<{ year: number; month: number; days: number }> = [];
  let segmentCursor = new Date(start.getFullYear(), start.getMonth(), 1);

  while (
    segmentCursor.getFullYear() < end.getFullYear() ||
    (segmentCursor.getFullYear() === end.getFullYear() &&
      segmentCursor.getMonth() <= end.getMonth())
  ) {
    const segYear = segmentCursor.getFullYear();
    const segMonth = segmentCursor.getMonth();
    const monthStart = new Date(segYear, segMonth, 1);
    const monthEnd = new Date(segYear, segMonth + 1, 0);
    const rangeStart = start > monthStart ? start : monthStart;
    const rangeEnd = end < monthEnd ? end : monthEnd;
    // A két dátum azonos hónapban van, az óraátállítás nem rövidítheti a fedezetet.
    const days = rangeEnd.getDate() - rangeStart.getDate() + 1;

    if (days > 0) {
      monthSegments.push({ year: segYear, month: segMonth, days });
    }

    segmentCursor = new Date(segYear, segMonth + 1, 1);
  }

  if (monthSegments.length === 0) {
    return createDueDateAllocation(occurrenceDate, roundedAmount);
  }

  const allocations: Record<string, number> = {};
  if (mode === 'equalMonthlySplit') {
    const monthCount = monthSegments.length;
    const base = Math.floor(roundedAmount / monthCount);
    let assigned = 0;
    monthSegments.forEach((segment, index) => {
      const key = toMonthKey(segment.year, segment.month);
      const value = index === monthCount - 1 ? roundedAmount - assigned : base;
      allocations[key] = value;
      assigned += value;
    });
    return allocations;
  }

  // proratedByDays: inclusive day-count based split with last-month remainder correction.
  const totalDays = monthSegments.reduce((sum, segment) => sum + segment.days, 0);
  let assigned = 0;
  monthSegments.forEach((segment, index) => {
    const key = toMonthKey(segment.year, segment.month);
    if (index === monthSegments.length - 1) {
      allocations[key] = roundedAmount - assigned;
      return;
    }
    const value = Math.min(roundedAmount - assigned, Math.round((roundedAmount * segment.days) / totalDays));
    allocations[key] = value;
    assigned += value;
  });

  return allocations;
}

export function buildFinancialAllocationForOccurrence(
  task: Task,
  occurrenceDate: Date,
  plannedAmount: number,
  paidAmount: number | undefined,
  statisticsBasis: StatisticsBasis,
  occurrenceKey: string
): { planned: Record<string, number>; paid: Record<string, number> } | null {
  // Reminder nem pénzügyi tétel.
  if (task.itemType === 'reminder') return null;
  // Törölt előfordulás semmilyen nézetben ne számítson.
  if (isOccurrenceDeleted(task, occurrenceKey)) return null;

  const allocate = (amount: number) => statisticsBasis === 'coveragePeriod'
    ? createCoverageAllocation(task, occurrenceDate, amount)
    : createDueDateAllocation(occurrenceDate, amount);
  const planned = allocate(plannedAmount);
  return { planned, paid: paidAmount === plannedAmount ? planned : allocate(paidAmount ?? 0) };
}

function emptyYear(year: number) {
  return {
    year, paidTotal: 0, plannedTotal: 0, recordedExpenseTotal: 0, shoppingTotal: 0,
    paidMonths: Array<number>(12).fill(0), plannedMonths: Array<number>(12).fill(0),
    paidQuarters: [0, 0, 0, 0], plannedQuarters: [0, 0, 0, 0],
    paidHalves: [0, 0], plannedHalves: [0, 0],
  };
}

export type StatisticsYear = ReturnType<typeof emptyYear>;

export function calculateYearlyStatistics(
  tasks: Task[], expenses: Expense[], shopping: ShoppingItem[], basis: StatisticsBasis, today: Date
): StatisticsYear[] {
  const endYear = today.getFullYear();
  // A feladatbejárás eleve a saját kezdőhónaptól dolgozik. Az üres évekhez
  // nem készül sor, de egy régi bejegyzés sem tűnhet el a kimutatásból.
  const years = new Map<number, StatisticsYear>();
  function add(year: number, month: number, planned: number, paid: number) {
    if (year < firstYear || year > endYear || (!planned && !paid)) return;
    let data = years.get(year);
    if (!data) {
      data = emptyYear(year);
      years.set(year, data);
    }
    const quarter = Math.floor(month / 3);
    const half = Math.floor(month / 6);
    data.paidTotal += paid;
    data.plannedTotal += planned;
    data.paidMonths[month] += paid;
    data.plannedMonths[month] += planned;
    data.paidQuarters[quarter] += paid;
    data.plannedQuarters[quarter] += planned;
    data.paidHalves[half] += paid;
    data.plannedHalves[half] += planned;
    return data;
  }

  forEachBillOccurrence(tasks, firstYear * 12, endYear * 12 + 11, today, (task, date, key, planned, paid) => {
    if (basis === 'coveragePeriod' && task.coverageType === 'period' && task.allocationMode !== 'dueDateOnly') {
      const split = buildFinancialAllocationForOccurrence(task, date, planned, paid, basis, key);
      if (!split) return;
      for (const [month, amount] of Object.entries(split.planned)) {
        add(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, amount, split.paid[month] ?? 0);
      }
    } else {
      add(date.getFullYear(), date.getMonth(), Math.round(planned), Math.round(paid ?? 0));
    }
  }, basis === 'coveragePeriod' ? coverageHorizon : undefined);

  // Csak kifejezett bizonylatkapcsolat zárhatja ki a bevásárlólistás költést.
  const linkedGroups = new Set<string>();
  for (const expense of expenses) {
    if (expense.shoppingPurchaseGroupId) linkedGroups.add(expense.shoppingPurchaseGroupId);
    const date = parseIsoDateStrict(expense.purchasedAt);
    if (!date) continue;
    const data = add(date.getFullYear(), date.getMonth(), 0, expense.amount);
    if (data) data.recordedExpenseTotal += expense.amount;
  }
  for (const item of shopping) {
    if (!item.completed || item.amount === undefined || !item.purchasedOn) continue;
    if (item.purchaseGroupId && linkedGroups.has(item.purchaseGroupId)) continue;
    const date = parseIsoDateStrict(item.purchasedOn);
    if (!date) continue;
    const data = add(date.getFullYear(), date.getMonth(), 0, item.amount);
    if (data) data.shoppingTotal += item.amount;
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}
