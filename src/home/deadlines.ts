import { id, validDay } from './types';
import type { AssetDates, Expense } from './types';

const presetCategories = [
  ['documents', 'Személyes okmányok'], ['vehicles', 'Gépjárművek'],
  ['insurance', 'Biztosítások'], ['health', 'Egészségügy'], ['warranty', 'Garanciák'],
  ['maintenance', 'Karbantartás'], ['contracts', 'Szerződések'],
  ['subscriptions', 'Előfizetések'], ['other', 'Egyéb'],
] as const;
export const reminderSteps = [180, 90, 60, 30, 14, 7, 3, 1, 0];
export const defaultSteps = [90, 30, 7, 1, 0];
export type DeadlineCategory = { id: string; title: string };
export type Renewal = {
  id: string;
  previousStart?: string;
  previousDue: string;
  renewedOn: string;
  start: string;
  due: string;
  cost?: number;
  booked: boolean;
  note?: string;
};
export type Deadline = {
  id: string;
  title: string;
  categoryId: string;
  start?: string;
  due: string;
  itemId?: string;
  link?: 'warranty' | 'maintenance';
  automaticTitle?: boolean;
  related?: string;
  place?: string;
  note?: string;
  estimate?: number;
  archived: boolean;
  archivedByItem?: boolean;
  enabled: boolean;
  offsets: number[];
  time: string;
  discreet: boolean;
  createdAt: string;
  updatedAt: string;
  history: Renewal[];
};
export type DeadlineState = {
  deadlines: Deadline[];
  categories: DeadlineCategory[];
  // A garancia kezdete már ismert lehet a lejárat előtt. Amint van lejárat,
  // mindkét dátum a határidőben található.
  warrantyStarts?: {itemId: string; start: string}[];
};
export type DeadlineBook = {state: DeadlineState; expenses: Expense[]};

function check(test: unknown, message: string): asserts test {
  if (!test) throw new Error(message);
}
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const amountOk = (value?: number) => value === undefined || (Number.isSafeInteger(value) && value >= 0);
const stamp = (value: unknown) => text(value) && validDay(value.slice(0, 10)) &&
  value[10] === 'T' && Number.isFinite(Date.parse(value));
const optionalText = (value: unknown) => value === undefined || typeof value === 'string';
const validKey = (value: unknown) => text(value) && value.length <= 128 && /^[a-zA-Z0-9._-]+$/.test(value);
const uniqueName = (title: string) => title.trim().toLocaleLowerCase('hu-HU');

export function emptyDeadlines(): DeadlineState {
  return { deadlines: [], categories: presetCategories.map(([id, title]) => ({id, title})) };
}
export function isDefaultCategory(key: string) {
  return presetCategories.some(([id]) => id === key);
}
export function saveDeadlineCategory(state: DeadlineState, title: string, key?: string): DeadlineState {
  check(text(title), 'Adj nevet a kategóriának.');
  check(!state.categories.some(c => c.id !== key && uniqueName(c.title) === uniqueName(title)), 'Már van ilyen kategória.');
  if (key) {
    check(!isDefaultCategory(key) && state.categories.some(c => c.id === key), 'Csak saját kategóriát módosíthatsz.');
    return {...state, categories: state.categories.map(c => c.id === key ? {...c, title: title.trim()} : c)};
  }
  return {...state, categories: [...state.categories, { id: id(), title: title.trim() }]};
}
export function deleteDeadlineCategory(state: DeadlineState, key: string): DeadlineState {
  check(!isDefaultCategory(key), 'Alapértelmezett kategória nem törölhető.');
  return {
    ...state,
    categories: state.categories.filter(c => c.id !== key),
    deadlines: state.deadlines.map(d => d.categoryId === key
      ? {...d, categoryId: 'other', updatedAt: new Date().toISOString()} : d),
  };
}

// A bemenet már a budapesti naptári nap. A napok közti távolságot
// így az átálláskor előforduló 23 vagy 25 órás helyi nap sem torzítja.
export function daysLeft(due: string, today: string) {
  return (Date.parse(due + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000;
}
export function deadlineLabel(days: number) {
  if (days < 0) return `${-days} napja lejárt`;
  if (days === 0) return 'Ma lejár';
  if (days === 1) return 'Holnap lejár';
  return `${days} nap van hátra`;
}
export function matchesDeadline(d: Deadline, filter: string | undefined, today: string): boolean {
  if (filter === 'archived') return d.archived;
  if (d.archived) return false;
  const left = daysLeft(d.due, today);
  if (filter === 'overdue') return left < 0;
  if (filter === 'soon') return left >= 0 && left <= 90;
  if (filter === 'week') return left >= 0 && left <= 7;
  if (filter === 'month') return left > 7 && left <= 30;
  if (filter === 'quarter') return left > 30 && left <= 90;
  if (filter === 'later') return left > 90;
  return true;
}

export function newDeadline(title = '', due = ''): Deadline {
  const now = new Date().toISOString();
  return {
    id: id(), title, categoryId: 'other', due, archived: false, enabled: true,
    offsets: [...defaultSteps], time: '09:00', discreet: false, createdAt: now, updatedAt: now, history: [],
  };
}
function checkRenewal(r: Renewal) {
  check(r && validKey(r.id) && validDay(r.renewedOn) && validDay(r.previousDue)
    && validDay(r.start) && validDay(r.due), 'Ellenőrizd a megújítás dátumait.');
  check(r.previousStart === undefined || (validDay(r.previousStart) && r.previousStart <= r.previousDue),
    'A régi érvényesség kezdete nem lehet a lejárat után.');
  check(r.start <= r.due && r.renewedOn <= r.due, 'Az új érvényesség vége nem előzheti meg a kezdetét vagy a megújítást.');
  check(r.due > r.previousDue, 'Az új lejáratnak későbbinek kell lennie az előzőnél.');
  check(amountOk(r.cost) && typeof r.booked === 'boolean' && optionalText(r.note), 'Hibás megújítási adat.');
  check(!r.booked || (r.cost ?? 0) >= 1, 'A költés rögzítéséhez legalább 1 Ft-ot adj meg.');
}
function checkDeadline(d: Deadline, categoryIds: Set<string>) {
  check(d && validKey(d.id) && text(d.title), 'Add meg a határidő nevét.');
  check(!('notificationIds' in d) && !('notificationId' in d), 'A mentés készülékhez kötött határidő-azonosítót tartalmaz.');
  check(categoryIds.has(d.categoryId), 'Ismeretlen határidő-kategória.');
  check(validDay(d.due), 'Adj meg valós lejárati dátumot ÉÉÉÉ-HH-NN formátumban.');
  check(d.start === undefined || (validDay(d.start) && d.start <= d.due),
    'Az érvényesség kezdete legyen valós dátum, legkésőbb a lejárat napja.');
  check(typeof d.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time), 'Az időpontot 00:00 és 23:59 között add meg.');
  check(Array.isArray(d.offsets) && d.offsets.every(n => Number.isInteger(n) && n >= 0 && n <= 36500)
    && new Set(d.offsets).size === d.offsets.length, 'A figyelmeztetésekhez 0 és 36 500 közötti különböző egész napokat adj meg.');
  check(!d.enabled || d.offsets.length, 'Válassz legalább egy értesítési napot, vagy kapcsold ki az értesítést.');
  check(amountOk(d.estimate), 'A várható költség nemnegatív, egész forintösszeg legyen.');
  check(typeof d.enabled === 'boolean' && typeof d.discreet === 'boolean' && typeof d.archived === 'boolean' &&
    (d.archivedByItem === undefined || (typeof d.archivedByItem === 'boolean' && (!d.archivedByItem || d.archived && d.link))) &&
    (d.automaticTitle === undefined || typeof d.automaticTitle === 'boolean') && [d.place, d.related, d.note].every(optionalText)
    && stamp(d.createdAt) && stamp(d.updatedAt) && Array.isArray(d.history), 'Hibás határidő-adat.');
  check(d.link === undefined || ((d.link === 'warranty' || d.link === 'maintenance') && text(d.itemId)),
    'Hiányzó leltári kapcsolat.');
  d.history.forEach((r, i) => {
    checkRenewal(r);
    if (i > 0) {
      const prev = d.history[i - 1];
      check(prev.due === r.previousDue && prev.start === r.previousStart && prev.renewedOn <= r.renewedOn,
        'Ellenőrizd a megújítások időrendjét és az egymást követő érvényességeket.');
    }
  });
  const latest = d.history[d.history.length - 1];
  if (latest) check(latest.due === d.due && latest.start === d.start, 'Az érvényesség nem egyezik az utolsó megújítással.');
}

export function validateDeadlines(value: unknown, expenses: Expense[], itemIds: Set<string>): DeadlineState {
  const state = value as DeadlineState;
  check(state && Array.isArray(state.deadlines) && Array.isArray(state.categories), 'Hiányos a határidők mentése.');
  const names = new Set<string>();
  const categories = new Set<string>();
  for (const cat of state.categories) {
    check(cat && validKey(cat.id) && text(cat.title) && !categories.has(cat.id) && !names.has(uniqueName(cat.title)),
      'Hiányzó vagy ismétlődő határidő-kategória.');
    names.add(uniqueName(cat.title));
    categories.add(cat.id);
  }
  check(presetCategories.every(([key]) => categories.has(key)), 'Hiányzik egy alapértelmezett határidő-kategória.');
  const identities = new Set<string>();
  const linkedDates = new Set<string>();
  const renewals = new Map<string,Renewal>();
  check(state.warrantyStarts === undefined || Array.isArray(state.warrantyStarts), 'Hibás garanciaadatok.');
  for (const row of state.warrantyStarts ?? []) {
    check(row && itemIds.has(row.itemId) && validDay(row.start) && !linkedDates.has('warranty:' + row.itemId), 'Hibás vagy ismétlődő garanciakezdet.');
    linkedDates.add('warranty:' + row.itemId);
  }
  for (const d of state.deadlines) {
    checkDeadline(d, categories);
    check(!identities.has(d.id), 'Ismétlődő határidő-azonosító.');
    identities.add(d.id);
    check(d.itemId === undefined || itemIds.has(d.itemId), 'A határidő ismeretlen leltári tételre hivatkozik.');
    if (d.link) {
      const key = d.link + ':' + d.itemId;
      check(!linkedDates.has(key), 'Ismétlődő leltári határidő.');
      linkedDates.add(key);
    }
    for (const r of d.history) {
      check(!renewals.has(r.id), 'Ismétlődő megújítás.');
      renewals.set(r.id, r);
    }
  }
  const linked = new Set<string>();
  for (const e of expenses) {
    if (e.renewalId === undefined) continue;
    const r = renewals.get(e.renewalId);
    check(r?.booked && r.cost === e.amount && e.purchasedAt === r.renewedOn && e.id === 'renewal-' + r.id
      && !linked.has(r.id) && !e.shoppingPurchaseGroupId, 'Sérült vagy ismétlődő megújítási költés.');
    linked.add(r.id);
  }
  for (const r of renewals.values()) check(!r.booked || linked.has(r.id), 'Hiányzik egy megújítási költés.');
  return state;
}

export function saveDeadline(state: DeadlineState, draft: Deadline): DeadlineState {
  const previous = state.deadlines.find(d => d.id === draft.id);
  const history = draft.history.slice();
  const last = history.length - 1;
  if (last >= 0) {
    check(draft.start, 'A legutóbbi megújítás kezdetét is add meg.');
    history[last] = {...history[last], start: draft.start, due: draft.due};
  }
  const updated = {
    ...draft, title: draft.title.trim(), updatedAt: new Date().toISOString(), history,
    offsets: [...draft.offsets].sort((a,b) => b - a),
  };
  checkDeadline(updated, new Set(state.categories.map(c => c.id)));
  return {...state, deadlines: previous
    ? state.deadlines.map(d => d.id === draft.id ? updated : d) : [updated, ...state.deadlines]};
}

// A napló rendezett, a legújabb bejegyzés van a végén. Egy korrekció
// a rákövetkező bejegyzés „korábbi időszak” mezőit is frissíti.
export function saveRenewal(book: DeadlineBook, deadlineId: string, draft: Renewal, correction = false): DeadlineBook {
  const d = book.state.deadlines.find(d => d.id === deadlineId);
  check(d, 'Ez a határidő már nem létezik.');
  const history = d.history.slice();
  const found = history.findIndex(r => r.id === draft.id);
  if (!correction && found >= 0) return book;
  check(!correction || found >= 0, 'Ez a megújítás már nem található.');
  check(!book.state.deadlines.some(other => other !== d && other.history.some(r => r.id === draft.id)),
    'Ez az azonosító már egy másik megújításhoz tartozik.');
  const index = correction ? found : history.length;
  check(correction || (!d.archived && draft.previousDue === d.due && draft.previousStart === d.start),
    'A határidő megváltozott. Nyisd meg újra a megújítást.');
  checkRenewal(draft);
  history[index] = {...draft};
  if (index + 1 < history.length) {
    history[index + 1] = {...history[index + 1], previousDue: draft.due, previousStart: draft.start};
  }
  const latest = history[history.length - 1];
  const state = saveDeadline(book.state, {...d, history, start: latest.start, due: latest.due});
  const expenseId = 'renewal-' + draft.id;
  const expenses = book.expenses.filter(e => e.renewalId !== draft.id);
  if (draft.booked && draft.cost) {
    check(!expenses.some(e => e.id === expenseId), 'Már létezik költés ezzel az azonosítóval.');
    expenses.unshift({
      id: expenseId, renewalId: draft.id, purchasedAt: draft.renewedOn, amount: draft.cost,
      merchant: d.title + ' · Megújítás', source: 'manual', note: draft.note,
      category: d.categoryId === 'vehicles' ? 'közlekedés' : d.categoryId === 'health' ? 'egészség' : 'egyéb',
    });
  }
  return {state, expenses};
}

export function removeDeadline(book: DeadlineBook, key: string): DeadlineBook {
  const found = book.state.deadlines.find(d => d.id === key);
  if (!found) return book;
  const ids = new Set(found.history.map(r => r.id));
  return {
    state: {...book.state, deadlines: book.state.deadlines.filter(d => d.id !== key)},
    expenses: book.expenses.map(e => e.renewalId && ids.has(e.renewalId) ? {...e, renewalId: undefined} : e),
  };
}

export function indexAssetDates(state: DeadlineState): Map<string,AssetDates> {
  const index = new Map<string, AssetDates>();
  for (const w of state.warrantyStarts ?? []) index.set(w.itemId,{itemId:w.itemId,warrantyStart:w.start});
  for (const d of state.deadlines) {
    if (!d.itemId || !d.link) continue;
    const itemId = d.itemId;
    const dates = index.get(itemId) ?? {itemId};
    index.set(itemId, d.link === 'warranty'
      ? {...dates,warrantyStart:d.start ?? dates.warrantyStart,warrantyId:d.id,warrantyEnd:d.due}
      : {...dates,maintenance:d.due,maintenanceId:d.id});
  }
  return index;
}

export function getAssetDates(state: DeadlineState, itemId: string): AssetDates {
  const warranty = state.deadlines.find(d => d.itemId === itemId && d.link === 'warranty');
  const service = state.deadlines.find(d => d.itemId === itemId && d.link === 'maintenance');
  return {
    itemId, warrantyId: warranty?.id, maintenanceId: service?.id,
    warrantyStart: warranty?.start ?? state.warrantyStarts?.find(w => w.itemId === itemId)?.start,
    warrantyEnd: warranty?.due, maintenance: service?.due,
  };
}

export function setAssetDates(state: DeadlineState, dates: AssetDates, itemName: string): DeadlineState {
  const {itemId, warrantyStart, warrantyEnd} = dates;
  check(!warrantyStart || validDay(warrantyStart), 'Ellenőrizd a garancia kezdetét.');
  const starts = (state.warrantyStarts ?? []).filter(w => w.itemId !== itemId);
  if (warrantyStart && !warrantyEnd) starts.push({itemId, start: warrantyStart});
  let next: DeadlineState = {...state, warrantyStarts: starts};
  for (const link of ['warranty', 'maintenance'] as const) {
    const due = link === 'warranty' ? warrantyEnd : dates.maintenance;
    const existing = next.deadlines.find(d => d.link === link && d.itemId === itemId);
    if (!due) {
      if (existing) next = saveDeadline(next, {...existing, link: undefined, archived: true, archivedByItem: undefined, automaticTitle: undefined});
      continue;
    }
    const title = itemName + (link === 'warranty' ? ' · Garancia' : ' · Karbantartás');
    const previous = existing ?? {...newDeadline(title, due), categoryId: link, automaticTitle: true};
    const start = link === 'warranty' ? warrantyStart || undefined : previous.start;
    const updatedTitle = previous.automaticTitle ? title : previous.title;
    if (existing && due === existing.due && start === existing.start && updatedTitle === existing.title) continue;
    next = saveDeadline(next, {
      ...previous, link, itemId, start, due, title: updatedTitle,
      archived: previous.due === due ? previous.archived : Boolean(previous.archivedByItem),
    });
  }
  return next;
}

export function setAssetArchived(state: DeadlineState, itemId: string, archived: boolean): DeadlineState {
  return {...state, deadlines: state.deadlines.map(d => {
    if (d.itemId !== itemId || !d.link || d.archived === archived || (!archived && !d.archivedByItem)) return d;
    return {...d, archived, archivedByItem: archived || undefined, updatedAt: new Date().toISOString()};
  })};
}
