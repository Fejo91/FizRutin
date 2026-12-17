import type { Task } from '../../App';
import {
  getCoveringPeriodChildren, getNextOccurrenceDate, getTaskOccurrenceKey, getTaskOccurrenceDatesInMonth,
  getTaskYear, indexTaskChildren, isOccurrenceDeleted, isOccurrencePaid, plannedForMonth, toLocalDateKey,
} from './occurrences';

export type ActivityStatus = 'late' | 'active' | 'upcoming' | 'settled' | 'background';

export function normalizeAnnualVisibleFromMonth(
  value: unknown,
  legacyDisplayMonths: unknown,
  fallbackMonth: number
): number {
  const parsed = Number(value);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 11) return Math.min(parsed, fallbackMonth);

  // A korábbi verzió több konkrét hónapot tárolt. Az első kiválasztott hónap
  // felel meg legjobban az új „ettől a hónaptól rendezésig” jelentésnek.
  if (Array.isArray(legacyDisplayMonths)) {
    const migratedMonths = legacyDisplayMonths
      .map((month) => Number(month))
      .filter((month) => Number.isInteger(month) && month >= 0 && month <= 11)
      .sort((a, b) => a - b);
    if (migratedMonths.length > 0) return Math.min(migratedMonths[0], fallbackMonth);
  }

  return Math.max(0, Math.min(11, fallbackMonth));
}

export function getAnnualVisibleFromMonth(task: Task): number {
  return normalizeAnnualVisibleFromMonth(
    task.annualVisibleFromMonth,
    task.annualDisplayMonths,
    task.dueMonth
  );
}

function toDateOnly(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

export function defaultPredictiveWindowDays(recurrence?: Task['recurrence']): number {
  const map: Record<NonNullable<Task['recurrence']>, number> = {
    napi: 1,
    heti: 3,
    havi: 7,
    negyedéves: 14,
    féléves: 21,
    éves: 30,
  };
  if (!recurrence) return 7;
  return map[recurrence] ?? 7;
}

export function getOccurrenceRevealDate(task: Task, occurrenceDate: Date): Date {
  const occurrenceDay = toDateOnly(occurrenceDate);

  if (!task.recurrence) {
    const revealDate = new Date(occurrenceDay);
    revealDate.setDate(
      revealDate.getDate() - (task.predictiveWindowDays ?? defaultPredictiveWindowDays())
    );
    return revealDate;
  }

  const mode = task.reappearanceMode ??
    (task.predictiveWindowDays !== undefined ? 'daysBeforeDue' : 'periodStart');
  if (mode === 'daysBeforeDue') {
    const revealDate = new Date(occurrenceDay);
    revealDate.setDate(
      revealDate.getDate() - (task.predictiveWindowDays ?? defaultPredictiveWindowDays(task.recurrence))
    );
    return revealDate;
  }

  if (task.recurrence === 'napi') return occurrenceDay;
  if (task.recurrence === 'heti') {
    const monday = new Date(occurrenceDay);
    const daysSinceMonday = (monday.getDay() + 6) % 7;
    monday.setDate(monday.getDate() - daysSinceMonday);
    return monday;
  }
  if (task.recurrence === 'éves') {
    return new Date(occurrenceDay.getFullYear(), getAnnualVisibleFromMonth(task), 1);
  }
  return new Date(occurrenceDay.getFullYear(), occurrenceDay.getMonth(), 1);
}

// Régi mentésben az éves díj korai rendezése a megjelenítés hónapjában
// is szerepelhet. Az ellenőrzéshez nem kell az egész tételt újranormalizálni.
export function isAnnualTaskPaidForYear(task: Task, year: number) {
  const key = getTaskOccurrenceKey(task, year, task.dueMonth);
  if (isOccurrenceDeleted(task, key)) return false;
  if (isOccurrencePaid(task, key, year, task.dueMonth)) return true;
  const prefix = year + '-';
  for (const record of [task.paidByMonth, task.paidByOccurrence]) {
    if (!record) continue;
    for (const k in record) if (k.startsWith(prefix) && record[k] === true) return true;
  }
  return false;
}

type Activity = { activityStatus: ActivityStatus; occurrenceDate: Date };
export function settlementFor(task: Task, date: Date, children?: Task[]) {
  const year = date.getFullYear(), month = date.getMonth();
  const related = children?.length ? getCoveringPeriodChildren(children, task, year, month) : undefined;
  const settlementTask = related?.length === 1 ? related[0] : task;
  const settlementConflict = (related?.length ?? 0) > 1;
  const occurrenceKey = settlementTask === task
    ? toLocalDateKey(year, month, date.getDate())
    : getTaskOccurrenceKey(settlementTask, year, month);
  const settlementIsPaid = !settlementConflict && (task.recurrence === 'éves'
    ? isAnnualTaskPaidForYear(task, year) : isOccurrencePaid(settlementTask, occurrenceKey, year, month));
  return { settlementTask, settlementConflict, settlementIsPaid, occurrenceKey };
}

function statusAt(task: Task, date: Date, today: Date, children?: Task[]): ActivityStatus | null {
  const year = date.getFullYear(), month = date.getMonth();
  const key = toLocalDateKey(year, month, date.getDate());
  if (isOccurrenceDeleted(task, key)) return null;
  const paid = children?.length || task.recurrence === 'éves' ? settlementFor(task, date, children).settlementIsPaid
    : isOccurrencePaid(task, key, year, month);
  if (paid) return 'settled';
  if (date < today) return 'late';
  if (date.getTime() === today.getTime()) return 'active';
  return today >= getOccurrenceRevealDate(task, date) ? 'upcoming' : 'background';
}

// A legrégebbi elmaradás elsőbbséget élvez az előrefizetéssel szemben.
// A bejárás az első nyitott alkalomnál megáll, egyébként a sorozat végét
// vagy a támogatott utolsó évet éri el. Nincs 5000 lépéses levágás.
export function getTaskActivitySnapshot(source: Task, today: Date, children?: Task[]): Activity | null {
  const day = toDateOnly(today);
  const year = getTaskYear(source, day);
  const task = source.dueYear === undefined ? { ...source, dueYear: year } : source;
  let previous: Activity | null = null;
  let futurePaid: Activity | null = null;
  let date: Date | null = getTaskOccurrenceDatesInMonth(task, year, task.dueMonth)[0] ?? null;
  while (date) {
    const status = statusAt(task, date, day, children);
    if (date <= day) {
      if (status === 'late' || status === 'active') return { activityStatus: status, occurrenceDate: date };
      previous = status === 'settled' ? { activityStatus: status, occurrenceDate: date } : null;
    } else if (status !== null) {
      if (status === 'upcoming') return { activityStatus: status, occurrenceDate: date };
      // A távoli következő ciklusig a legutóbbi rendezett kártya marad
      // visszavonható. Egy már előre rendezett következő alkalom ezt felváltja.
      if (futurePaid) return { ...futurePaid, activityStatus: 'background' };
      if (status === 'background') return { activityStatus: status, occurrenceDate: previous?.occurrenceDate ?? date };
      futurePaid = { activityStatus: status, occurrenceDate: date };
    }
    date = getNextOccurrenceDate(task, date);
  }
  return futurePaid ?? previous;
}

export function getReferenceOccurrenceDateForActivity(task: Task, today: Date, children?: Task[]) {
  return getTaskActivitySnapshot(task, today, children)?.occurrenceDate ?? null;
}

export function getTaskActivityStatus(task: Task, today: Date, children?: Task[]) {
  return getTaskActivitySnapshot(task, today, children)?.activityStatus ?? null;
}

export function isTaskVisibleInActiveList(status: ActivityStatus): boolean {
  return status === 'late' || status === 'active' || status === 'upcoming';
}

const labelDate = new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: 'long', day: 'numeric' });

function getLastSettlementLabel(task: Task): string | null {
  let latestPaidAt: Date | null = null;
  for (const timestamp of Object.values(task.paidAtByOccurrence ?? {})) {
    if (typeof timestamp !== 'string') continue;
    const candidate = new Date(timestamp);
    if (Number.isNaN(candidate.getTime())) continue;
    if (!latestPaidAt || candidate > latestPaidAt) latestPaidAt = candidate;
  }

  if (latestPaidAt) {
    return `Utoljára rendezve: ${labelDate.format(latestPaidAt)}`;
  }

  // Régi mentéseknél még nem volt külön rendezési időpont. Ilyenkor az
  // utolsó rendezett előfordulást tudjuk biztosan megmutatni.
  let lastPaidOccurrence: string | null = null;
  for (const [key, paid] of Object.entries(task.paidByOccurrence ?? {})) {
    if (paid !== true || !/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    if (!lastPaidOccurrence || key > lastPaidOccurrence) lastPaidOccurrence = key;
  }
  if (!lastPaidOccurrence) return task.paid ? 'Korábban már rendezve' : null;
  const [year, month, day] = lastPaidOccurrence.split('-').map(Number);
  const occurrence = new Date(year, month - 1, day);
  return `Utolsó rendezett időszak: ${labelDate.format(occurrence)}`;
}

const activityOrder: Record<ActivityStatus, number> = {
  late: 0, active: 1, upcoming: 2, background: 3, settled: 4,
};

export function buildTaskEntries(tasks: Task[], today: Date, index = indexTaskChildren(tasks)) {
  const entries = [];
  for (const task of tasks) {
    if (task.parentTaskId) continue;
    const children = index.get(task.id);
    const snapshot = getTaskActivitySnapshot(task, today, children);
    if (!snapshot) continue;
    const { occurrenceDate } = snapshot;
    const settlement = settlementFor(task, occurrenceDate, children);
    const { settlementTask, settlementConflict, settlementIsPaid } = settlement;
    const settlementAmount = settlementConflict || settlementTask.itemType === 'reminder' ||
      settlementTask.paymentType === 'nincs összeg' ||
      (settlementTask.amount === undefined && settlementTask.monthlyAmount === undefined)
        ? undefined : plannedForMonth(settlementTask, occurrenceDate.getFullYear(), occurrenceDate.getMonth());
    const activityStatus = settlementTask !== task && settlementIsPaid ? 'settled' : snapshot.activityStatus;
    entries.push({
      task, occurrenceDate, ...settlement, settlementAmount, activityStatus,
      lastSettlementLabel: getLastSettlementLabel(settlementTask),
    });
  }
  return entries.sort((a,b) => activityOrder[a.activityStatus] - activityOrder[b.activityStatus] ||
    a.occurrenceDate.getTime() - b.occurrenceDate.getTime() || a.task.title.localeCompare(b.task.title, 'hu'));
}
