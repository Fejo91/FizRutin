import type { Task } from '../../App';
import {
  getCoveringPeriodChildren, getTaskOccurrenceDatesInMonth, getTaskOccurrenceKey,
  isOccurrenceDeleted, isOccurrencePaid, plannedForMonth, toLocalDateKey,
} from '../finance/occurrences';
import type { Candidate } from '../home/alerts';

export const taskChannel = 'payments';
export const taskPrefix = 'fizrutin-task:';
export const scheduleLimit = 240;
export const rollingDays = 400;
export type NotificationRules = {
  getOccurrenceRevealDate: (task: Task, occurrence: Date) => Date;
  isAnnualTaskPaidForYear: (task: Task, year: number) => boolean;
  formatAmount: (amount: number) => string;
};

// Időpont, hátralévő napok, majd egyezéskor az okmány és a stabil azonosító.
// Azonos időpontú esedékesség mindig megelőzi a távoli előjelzést.
export function compareJobs(a: Candidate, b: Candidate) {
  return a.at - b.at || a.priority - b.priority ||
    (a.notice.identifier < b.notice.identifier ? -1 : a.notice.identifier > b.notice.identifier ? 1 : 0);
}

function calendarKey(d: Date) {
  return toLocalDateKey(d.getFullYear(), d.getMonth(), d.getDate());
}

type Candidates = {jobs: Candidate[]; overflow: boolean};
type ToTime = (key: string) => number;

// A 12 előfordulás helyett időben gördülő ablakot használunk. A távoli első
// esedékesség megmarad akkor is, ha a kezdőnap vagy az előrefizetés miatt
// a teljes ablak üres. Egy tétel napi két azonos időpontja egy jelzés.
export function taskNotices(tasks: Task[], rules: NotificationRules, today: string, toTime: ToTime): Candidates {
  const children = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.parentTaskId) continue;
    const list = children.get(task.parentTaskId) ?? [];
    list.push(task);
    children.set(task.parentTaskId, list);
  }
  const firstDay = Date.parse(today + 'T00:00:00Z');
  const horizon = firstDay + rollingDays * 86400000;
  const thisYear = Number(today.slice(0,4));
  const currentMonth = thisYear * 12 + Number(today.slice(5,7)) - 1;
  const times = new Map<string,number>();
  const todayTime = toTime(today);
  const jobs: Candidate[] = [];
  const currentDay: Candidate[] = [];
  let overflow = false;
  // Legfeljebb a mai (már elsült vagy késő) és a következő 240 jelzés
  // kell. A korábbi napokat nem kell az első előfordulástól végigléptetni.
  function add(job: Candidate) {
    if (job.at === todayTime) { currentDay.push(job); return; }
    let lo = 0, hi = jobs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareJobs(jobs[mid], job) <= 0) lo = mid + 1;
      else hi = mid;
    }
    if (lo < scheduleLimit) jobs.splice(lo, 0, job);
    if (jobs.length > scheduleLimit || lo >= scheduleLimit) {
      jobs.length = scheduleLimit;
      overflow = true;
    }
  }
  for (const raw of tasks) {
    if (raw.parentTaskId || (!raw.recurrence && raw.paid && raw.endDueMonth === undefined)) continue;
    const task = raw.dueYear === undefined ? {...raw, dueYear:thisYear} : raw;
    const firstMonth = (task.dueYear ?? thisYear) * 12 + task.dueMonth;
    const periodEnd = task.endDueMonth !== undefined
      ? (task.endDueYear ?? task.dueYear ?? thisYear) * 12 + task.endDueMonth
      : task.recurrence ? 9999 * 12 + 11 : firstMonth;
    const related = children.get(task.id) ?? [];
    const notices = new Map<number, Candidate>();
    // Figyelembe vesszük az ablakon kívüli esedékesség ablakba eső
    // előjelzését is, beleértve a többéves egyedi előrejelzést.
    const maxLead = task.predictiveWindowDays ?? (task.recurrence === 'éves' ? 366 :
      task.recurrence === 'napi' ? 1 : task.recurrence === 'heti' ? 7 : 31);
    const latest = jobs.length < scheduleLimit ? Infinity : jobs[scheduleLimit - 1].at;
    let previousAmount: number | undefined;
    let body = task.title;
    function offer(key: string, days: number, amount?: number) {
      if (key < today) return;
      let at = times.get(key);
      if (at === undefined) { at = toTime(key); times.set(key,at); }
      const priority = 2 * days + 1;
      if ((notices.get(at)?.priority ?? Infinity) <= priority) return;
      if (previousAmount !== amount) {
        previousAmount = amount;
        body = task.title + (amount ? ' · ' + rules.formatAmount(amount) : '');
      }
      notices.set(at, {at, priority, notice: {
        identifier: taskPrefix + task.id + ':' + key,
        title: days ? 'Újra aktuális' : 'Ma esedékes', body, data: {taskId:task.id}, trigger: at,
      }});
    }
    let found = false;
    for (let index = Math.max(currentMonth, firstMonth); index <= periodEnd; index++) {
      const year = Math.floor(index / 12), month = index % 12;
      const start = Date.UTC(year,month,1);
      const earliest = start - maxLead * 86400000;
      if (earliest > horizon && found) break;
      if (earliest > latest) {
        overflow = true;
        break;
      }
      const covering = related.length ? getCoveringPeriodChildren(related, task, year, month) : [];
      const settlement = covering.length === 1 ? covering[0] : task;
      for (const due of getTaskOccurrenceDatesInMonth(task, year, month)) {
        const dueDay = Date.UTC(year,month,due.getDate());
        if (dueDay < firstDay) continue;
        if (dueDay - maxLead * 86400000 > latest) { overflow = true; break; }
        const key = calendarKey(due);
        if (isOccurrenceDeleted(task, key)) continue;
        const settlementKey = settlement === task ? key : getTaskOccurrenceKey(settlement, year, month);
        const paid = task.recurrence === 'éves' ? rules.isAnnualTaskPaidForYear(task, year)
          : covering.length <= 1 && isOccurrencePaid(settlement, settlementKey, year, month);
        if (paid) continue;
        const amount = covering.length > 1 || task.itemType === 'reminder' ||
          settlement.paymentType === 'nincs összeg' ? undefined : plannedForMonth(settlement,year,month);
        const reveal = rules.getOccurrenceRevealDate(task, due);
        const openingDay = Date.UTC(reveal.getFullYear(),reveal.getMonth(),reveal.getDate());
        if (dueDay <= horizon || !found) offer(key, 0, amount);
        if (openingDay < dueDay && (openingDay <= horizon || !found)) {
          offer(calendarKey(reveal), (dueDay-openingDay)/86400000, amount);
        }
        found = true;
      }
    }
    for (const job of notices.values()) add(job);
  }
  return {jobs:currentDay.concat(jobs), overflow};
}
