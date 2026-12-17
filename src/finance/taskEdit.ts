import type { Task } from '../../App';
import { getTaskOccurrenceDatesInMonth, getTaskOccurrenceKey, isBillingPeriod,
  isOccurrenceDeleted, isOccurrencePaid, parseIsoDateStrict, toLocalDateKey } from './occurrences';

// A nem látható kiadási mezők az emlékeztetőre sem a képernyőn,
// sem az ellenőrzés és a mentés során nem lehetnek hatással.
export function effectiveTaskKind(item: NonNullable<Task['itemType']>, category: Task['paymentType'],
  repeat: Task['recurrence'], locked?: Task) {
  const itemType = locked ? locked.itemType ?? 'payment' : item;
  const paymentType = itemType === 'payment' ? category : undefined;
  const recurrence = locked ? locked.recurrence : paymentType === 'rezsi' ? 'havi' : repeat;
  return { itemType, paymentType, recurrence };
}

// Ugyanaz a rendezés a régi havi és az új napi kulcs alatt is szerepelhet.
// Az éves tétel régi emlékeztetőhónapjait szintén csak egyszer számoljuk.
export function recordedPayments(task: Task): number {
  const paid = new Set<string>();
  const byDay = task.recurrence === 'napi' || task.recurrence === 'heti';
  for (const map of [task.paidByMonth, task.paidByOccurrence]) {
    if (!map) continue;
    for (const [key, value] of Object.entries(map)) {
      if (!value) continue;
      const year = Number(key.slice(0,4));
      const month = task.recurrence === 'éves' ? task.dueMonth : Number(key.slice(5,7)) - 1;
      if (byDay && key.length === 7) {
        for (const date of getTaskOccurrenceDatesInMonth(task, year, month)) {
          const day = toLocalDateKey(year, month, date.getDate());
          if (isOccurrencePaid(task, day, year, month)) paid.add(day);
        }
        continue;
      }
      const anchor = byDay && key.length === 10 ? key : getTaskOccurrenceKey(task, year, month);
      if (isOccurrenceDeleted(task, anchor)) continue;
      if (task.recurrence === 'éves' || isOccurrencePaid(task, anchor, year, month)) paid.add(anchor);
    }
  }
  return paid.size;
}

export type DeleteTarget =
  | { kind: 'series'; task: Task }
  | { kind: 'period'; task: Task }
  | { kind: 'occurrence'; task: Task; key: string };

export function hasSeries(task: Task, periods: Task[]) {
  return Boolean(task.recurrence || periods.length || isBillingPeriod(task));
}

// A kártyáról a gyermek azonosítója is érkezhet. A cél és az érintett
// rekordok kizárólag az aktuális, teljes tétellistából származnak.
export function deletionPlan(tasks: Task[], target: DeleteTarget) {
  const item = tasks.find(t => t.id === target.task.id);
  if (!item) return;
  const root = item.parentTaskId ? tasks.find(t => t.id === item.parentTaskId) : item;
  if (!root || root.parentTaskId) return;
  const periods = tasks.filter(t => t.parentTaskId === root.id);
  const completed = root.itemType === 'reminder' ? 'teljesítés' : 'befizetés';
  const suffix = '\n\nVisszavonható a következő tételmódosításig.';
  if (target.kind === 'period') {
    if (!item.parentTaskId) return;
    return {
      id: item.id, title: 'Egyetlen időszak törlése?', confirmLabel: 'Időszak törlése',
      message: item.title + '\n1 kapcsolódó időszak · ' + recordedPayments(item) + ' rögzített ' + completed +
        '\nAz alaptétel és a többi időszak megmarad.' + suffix,
    };
  }
  if (target.kind === 'occurrence') {
    const date = parseIsoDateStrict(target.key);
    if (!date || isOccurrenceDeleted(item, target.key) ||
        !getTaskOccurrenceDatesInMonth(item, date.getFullYear(), date.getMonth())
          .some(d => d.getDate() === date.getDate())) return;
  }
  if (target.kind === 'occurrence' && (item.recurrence || isBillingPeriod(item))) {
    return {
      id: item.id, key: target.key, title: 'Egyetlen alkalom törlése?', confirmLabel: 'Alkalom törlése',
      message: item.title + '\n' + target.key +
        '\nCsak ez az alkalom és a hozzá tartozó ' + completed + ' törlődik.' + suffix,
    };
  }
  if (target.kind === 'occurrence' && (item.parentTaskId || periods.length)) return;
  const series = hasSeries(root, periods);
  const count = periods.reduce((n, t) => n + recordedPayments(t), recordedPayments(root));
  return {
    id: root.id, title: series ? 'Teljes sorozat törlése?' : 'Tétel törlése?',
    confirmLabel: series ? 'Teljes sorozat törlése' : 'Tétel törlése',
    message: root.title + '\n' + periods.length + ' kapcsolódó időszak · ' + count + ' rögzített ' + completed +
      (series ? '\nAz alaptétel, az összes időszak és a hozzájuk tartozó előzmények is törlődnek.' : '') + suffix,
  };
}

export function removePlanned(tasks: Task[], plan: NonNullable<ReturnType<typeof deletionPlan>>) {
  if (plan.key === undefined) return tasks.filter(t => t.id !== plan.id && t.parentTaskId !== plan.id);
  const key = plan.key;
  return tasks.map(t => {
    if (t.id !== plan.id) return t;
    const updated = { ...t, paid: false, deletedOccurrences: { ...t.deletedOccurrences, [key]: true },
      paidByMonth: { ...t.paidByMonth }, paidByOccurrence: { ...t.paidByOccurrence },
      paidAmounts: { ...t.paidAmounts }, paidAtByOccurrence: { ...t.paidAtByOccurrence } };
    for (const map of [updated.paidByMonth, updated.paidByOccurrence, updated.paidAmounts, updated.paidAtByOccurrence]) {
      delete map[key];
      if (t.recurrence !== 'napi' && t.recurrence !== 'heti') delete map[key.slice(0,7)];
      if (t.recurrence === 'éves') {
        for (const k of Object.keys(map)) if (k.startsWith(key.slice(0,5))) delete map[k];
      }
    }
    return updated;
  });
}
