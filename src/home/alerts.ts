import type { Deadline } from './deadlines';
import type { Home } from './ledger';
import { stockAlerts } from './stockModel';
import { dayKey } from './types';
import { compareJobs, taskPrefix, taskChannel, scheduleLimit } from '../notifications/taskNotices';
import type { taskNotices } from '../notifications/taskNotices';
import { deliveryLabels, journalChannel, journalNotices, journalThreshold, type JournalReceipt } from '../garage/notices';

type Destination = { page: 'requests' | 'deadlines' | 'journal'; focusId?: string; filter?: string };
export function homeNotificationTarget(data?: Record<string, unknown>): Destination | null {
  const key = typeof data?.focusId === 'string' && data.focusId.trim() ? data.focusId : undefined;
  if (data?.kind === 'home-deadline' && key) return { page: 'deadlines', focusId: key };
  if (data?.kind === 'home-journal') return key ? {page:'journal',focusId:key}
    : data.all === true ? {page:'journal'} : null;
  if (data?.kind === 'home-stock') return key ? { page: 'requests', focusId: key } : { page: 'requests', filter: 'shortage' };
  return null;
}

export const channelId = 'home-alerts';
const prefix = 'fizrutin-home:';
const instantId = prefix + 'stock';
const dailyId = prefix + 'daily';
const dayMs = 86400000;
const dateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Budapest', hourCycle: 'h23', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function offsetAt(utc: number) {
  const units: Record<string, number> = {};
  for (const part of dateTime.formatToParts(new Date(utc))) {
    if (part.type !== 'literal') units[part.type] = Number(part.value);
  }
  return Date.UTC(units.year, units.month - 1, units.day, units.hour % 24, units.minute) - utc;
}

// Nem a telefon időzónájából indulunk ki. Az átállás két oldalán érvényes
// eltolásból az ősszel kétszer előforduló időpontnál az elsőt választjuk.
// A tavasszal kimaradó órát előretoljuk, pl. 02:30 helyett 03:30.
const zones = new Map<number, [number, number]>();
export function budapestTime(day: string, time: string, previousDays = 0): number {
  const midnight = Date.parse(day + 'T00:00:00Z') - previousDays * dayMs;
  const [hours, minutes] = time.split(':').map(Number);
  const local = midnight + (hours * 60 + minutes) * 60000;
  let offsets = zones.get(midnight);
  if (!offsets) {
    offsets = [offsetAt(midnight - dayMs / 2), offsetAt(midnight + dayMs / 2)];
    if (zones.size >= 4096) zones.clear();
    zones.set(midnight, offsets);
  }
  const [before, after] = offsets;
  if (before === after || offsetAt(local - before) === before) return local - before;
  return offsetAt(local - after) === after ? local - after : local - before;
}

type StockRow = ReturnType<typeof stockAlerts>[number];
// A készletciklus nyugtázása csak helyi állapot. A mentésbe sem ez,
// sem a telefonon létrehozott értesítések azonosítói nem kerülnek.
export type StockReceipt = { cycle: string; at: number };
type Trigger = number | string | null; // UTC milliszekundum, napi ÓÓ:PP, azonnali
export type Notice = {
  identifier: string;
  title: string;
  body: string;
  data: {kind: 'home-stock' | 'home-deadline' | 'home-journal'; focusId?: string; taskId?: never; all?: boolean}
    | {taskId: string; kind?: never; focusId?: never; all?: never};
  trigger: Trigger;
};
export type Observed = {
  identifier: string;
  title?: string | null;
  body?: string | null;
  data?: Record<string, unknown>;
  trigger: Trigger;
  channel?: string;
};
export type Snapshot = {
  access: 'ready' | 'denied' | 'disabled';
  taskAccess?: 'ready' | 'denied' | 'disabled';
  journalAccess?: 'ready' | 'denied' | 'disabled';
  journalReceipts?: JournalReceipt[];
  journalUnreadable?: boolean;
  limit?: number;
  scheduled: Observed[];
  presented: Observed[];
  receipts: StockReceipt[];
  receiptsUnavailable?: boolean;
  budapestDevice: boolean;
};
export type AlertDriver = {
  snapshot: () => Promise<Snapshot>;
  verify: () => Promise<Observed[]>;
  verifyPresented?: () => Promise<Observed[]>;
  cancel: (identifier: string) => Promise<void>;
  dismiss: (identifier: string) => Promise<void>;
  schedule: (notice: Notice) => Promise<void>;
  persist: (receipts: StockReceipt[]) => Promise<void>;
  persistJournal: (receipts: JournalReceipt[]) => Promise<void>;
};
export type DeadlineAlertStatus = {next?: string; error?: string; delivery?: string};
export type AlertStatus = {
  status: string;
  warning: boolean;
  deadlineStatus: ReadonlyMap<string,DeadlineAlertStatus>;
  journalStatus: ReadonlyMap<string,DeadlineAlertStatus>;
};
export function unavailableStatus(home: Home, status: string, warning: boolean): AlertStatus {
  const deadlineStatus = new Map<string,DeadlineAlertStatus>();
  for (const d of home.documents.deadlines) {
    if (d.enabled && !d.archived) deadlineStatus.set(d.id,{error:status});
  }
  const journalStatus = new Map<string,DeadlineAlertStatus>();
  for (const plan of home.garage?.plans ?? []) {
    if (plan.enabled && !plan.archived) journalStatus.set(plan.id,{error:status});
  }
  return {status, warning, deadlineStatus, journalStatus};
}

function deadlineNotice(d: Deadline, days: number, at: number): Notice {
  return {
    identifier: prefix + d.id + ':' + days,
    title: d.discreet ? 'FizRutin · Határidő' : d.title,
    body: d.discreet ? 'Nézd meg a határidőidet az Otthon menüben.'
      : (days === 0 ? 'Ma lejár' : days === 1 ? 'Holnap lejár' : 'Még ' + days + ' nap van hátra') + ' · ' + d.due,
    data: { kind: 'home-deadline', focusId: d.id },
    trigger: at,
  };
}

const quantity = new Intl.NumberFormat('hu-HU',{ maximumFractionDigits: 3 });
function stockNotice(identifier: string, rows: StockRow[], trigger: Trigger): Notice {
  const first = rows[0];
  const single = rows.length === 1;
  const names = rows.slice(0, 3).map(row => row.title).join(', ');
  return {
    identifier, trigger,
    title: single ? 'Utánpótlás szükséges' : rows.length + ' termékből kell utánpótlás',
    body: single
      ? first.title + ' – ' + quantity.format(first.quantity) + ' ' + first.unit + ' maradt. Javasolt beszerzés: ' +
        quantity.format(first.suggested) + ' ' + first.unit + '.'
      : names + (rows.length > 3 ? ' és még ' + (rows.length - 3) + ' tétel.' : '.'),
    data: single ? {kind: 'home-stock', focusId: first.requestId} : {kind: 'home-stock'},
  };
}
function same(actual: Observed, wanted: Notice) {
  const task = wanted.data.taskId !== undefined;
  const channel = task ? taskChannel : wanted.data.kind === 'home-journal' ? journalChannel : channelId;
  return actual.title === wanted.title && actual.body === wanted.body &&
    (task ? actual.data?.taskId === wanted.data.taskId
      : actual.data?.kind === wanted.data.kind && actual.data?.focusId === wanted.data.focusId &&
        actual.data?.all === wanted.data.all) &&
    actual.trigger === wanted.trigger && actual.channel === channel;
}

export type Candidate = {
  at: number;
  priority: number;
  notice: Notice;
  acknowledge?: StockRow[];
  journalKey?: string;
};
type TaskPlan = (today: string) => ReturnType<typeof taskNotices>;
function candidates(home: Home, now: number, snapshot: Snapshot, taskPlan?: TaskPlan) {
  const today = dayKey(new Date(now));
  const dayStart = Date.parse(today + 'T00:00:00Z');
  const expected = new Map<string, Notice>();
  const queue: Candidate[] = [];
  const past = new Set(snapshot.presented.concat(snapshot.scheduled).map(n => n.identifier));
  function add(candidate: Candidate) {
    expected.set(candidate.notice.identifier, candidate.notice);
    if (candidate.at > now) queue.push(candidate);
  }
  for (const d of home.documents.deadlines) {
    if (d.archived || !d.enabled || d.due < today) continue;
    const due = Date.parse(d.due + 'T00:00:00Z');
    for (const days of d.offsets) {
      if (due - days * dayMs < dayStart) continue;
      const at = budapestTime(d.due, d.time, days);
      if (at > now || past.has(prefix + d.id + ':' + days)) {
        add({at, priority: 2 * days, notice: deadlineNotice(d, days, at)});
      }
    }
  }
  const {mode, time} = home.alerts;
  const cycles = new Map(home.stock.items.map(i => [i.id, i.cycle]));
  const live = new Set(cycles.values());
  const rows = stockAlerts(home.stock, today, true);
  for (const row of rows) live.add(row.cycle);
  const seen = new Map(snapshot.receipts.filter(r => live.has(r.cycle) && r.at <= now).map(r => [r.cycle, r.at]));
  // A halasztás önálló, egyszeri emlékeztető, de amikor lejár, az eredeti
  // hiányciklus is nyugtázott marad (pl. részleges beszerzés után).
  for (const row of rows) {
    const original = cycles.get(row.itemId);
    const sent = seen.get(row.cycle);
    if (original && sent !== undefined && !seen.has(original)) seen.set(original, sent);
  }
  let rolling = false;
  if (rows.length && mode === 'daily') {
    const first = rows.reduce((day,r) => !r.deferredUntil || r.deferredUntil <= today ? today
      : r.deferredUntil < day ? r.deferredUntil : day, '9999-12-31');
    const allActive = rows.every(r => !r.deferredUntil || r.deferredUntil <= today);
    if (snapshot.budapestDevice && allActive) {
      const currentTime = budapestTime(today, time);
      const at = currentTime <= now ? budapestTime(today,time,-1) : currentTime;
      add({at, priority: 2, notice: stockNotice(dailyId, rows, time)});
    } else {
      // Az Android napi triggerének nincs kezdőnapja, és a telefon zónáját
      // követi. Halasztás vagy utazás esetén pontos naptári napokat adunk át.
      rolling = true;
      const from = Date.parse(first + 'T00:00:00Z');
      for (let i = 0; i < 30 && from + i * dayMs <= Date.UTC(9999,11,31); i++) {
        const key = new Date(from + i * dayMs).toISOString().slice(0,10);
        const at = budapestTime(key, time);
        const active = rows.filter(r => !r.deferredUntil || r.deferredUntil <= key);
        add({at, priority: 2, notice: stockNotice(dailyId + ':' + key, active, at)});
      }
    }
  }
  let instant: Notice | undefined;
  let current: StockRow[] = [];
  if (mode === 'immediate') {
    const groups = new Map<string, StockRow[]>();
    for (const row of rows) {
      const date = row.deferredUntil;
      if (!date) {
        current.push(row);
        continue;
      }
      const group = groups.get(date) ?? [];
      group.push(row);
      groups.set(date, group);
    }
    for (const [date, group] of groups) {
      const at = budapestTime(date, time);
      const notice = stockNotice(instantId + ':' + date, group, at);
      if (at > now) add({at, priority: 2, notice, acknowledge: group});
      else {
        if (date === today) expected.set(notice.identifier, notice);
        if (past.has(notice.identifier)) {
          for (const row of group) seen.set(row.cycle, at);
        }
        for (const row of group) if (!seen.has(row.cycle)) current.push(row);
      }
    }
    if (current.length) {
      const notice = stockNotice(instantId, current, null);
      expected.set(instantId, notice);
      if (!snapshot.receiptsUnavailable && current.some(r => !seen.has(r.cycle))) instant = notice;
    }
  }
  const tasks = taskPlan?.(today);
  for (const job of tasks?.jobs ?? []) add(job);
  const journal = journalNotices(home.garage,today,now,budapestTime,
    snapshot.journalReceipts ?? [],snapshot.presented,snapshot.scheduled);
  for (const job of journal.jobs) add(job);
  if (journal.instant) expected.set(journal.instant.identifier,journal.instant);
  return {queue, expected, seen, instant, current, rolling, tasks, journal};
}

// A régi verzió véletlenszerű Expo-azonosítót tárolt. A változatlan
// fizetés a tartalma, a csatornája és az időpontja alapján megtartható.
function legacyKey(notice: Pick<Observed, 'data' | 'trigger'>) {
  return typeof notice.data?.taskId === 'string' && typeof notice.trigger === 'number'
    ? notice.data.taskId + ':' + notice.trigger : undefined;
}

const clockFormat = new Intl.DateTimeFormat('hu-HU', {
  timeZone: 'Europe/Budapest', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});

export async function syncAlerts(
  home: Home, driver: AlertDriver, taskPlan?: TaskPlan, clock = Date.now, current = () => true,
): Promise<AlertStatus> {
  // A két lista ugyanahhoz az induló pillanatképhez tartozzon akkor is,
  // ha az adapter a műveletek közben frissíti a saját állapotát.
  const snapshot = {...await driver.snapshot()};
  const now = clock();
  const {queue, expected, seen, instant, current: low, rolling, tasks, journal} = candidates(home, now, snapshot, taskPlan);
  const ready = snapshot.access === 'ready';
  const taskReady = (snapshot.taskAccess ?? snapshot.access) === 'ready';
  const journalReady = (snapshot.journalAccess ?? snapshot.access) === 'ready';
  const legacy = new Map<string, Notice>();
  for (const job of tasks?.jobs ?? []) legacy.set(legacyKey(job.notice)!, job.notice);
  const payment = (n: Observed) => !!tasks && (n.identifier.startsWith(taskPrefix) ||
    (typeof n.data?.taskId === 'string' && (!n.channel || n.channel === taskChannel)));
  const managed = (n: Observed) => n.identifier.startsWith(prefix) || payment(n);
  const enabled = (n: Notice) => n.data.taskId ? taskReady : n.data.kind === 'home-journal' ? journalReady : ready;
  function lookup(actual: Observed) {
    const wanted = expected.get(actual.identifier);
    if (wanted || !payment(actual)) return wanted;
    const key = legacyKey(actual);
    return key ? legacy.get(key) : undefined;
  }
  // Azonnali összesítők nem foglalnak időzített helyet. Másik csatorna
  // bejegyzéseit sosem töröljük. Az Android által ma késleltetett, még
  // sorban álló jelzést sem ütemezzük újra.
  const limit = snapshot.limit ?? scheduleLimit;
  const delayed=new Map(journal.waiting.map(row=>[row.notice.identifier,row]));
  let reserved = 0;
  const retain = new Map<string,string>();
  for (const actual of snapshot.scheduled) {
    if (!managed(actual)) { reserved++; continue; }
    const wanted = lookup(actual);
    if (wanted?.data.kind==='home-journal' && typeof wanted.trigger==='number' && wanted.trigger<=now &&
        !delayed.has(actual.identifier)) continue; // Már látható, az esetleges második példány törlendő.
    if (!wanted || !enabled(wanted) || !same(actual, wanted)) continue;
    if (!retain.has(wanted.identifier) || wanted.identifier === actual.identifier) {
      retain.set(wanted.identifier, actual.identifier);
    }
  }
  for (const key of retain.keys()) {
    const trigger = expected.get(key)?.trigger;
    if (typeof trigger === 'number' && trigger <= now) reserved++;
  }
  const capacity = Math.max(0, limit - reserved);
  const available = queue.filter(job => enabled(job.notice)).sort(compareJobs);
  const selected = available.slice(0, capacity);
  const keys = new Set(selected.map(job => job.notice.identifier));
  const failures = new Set<string>();
  const rejected = new Set<string>();
  const stale = new Set<string>();
  const deadlineStatus = new Map<string,DeadlineAlertStatus>();
  const journalStatus = new Map<string,DeadlineAlertStatus>();
  function problem(job: Notice | Observed, error: string) {
    if (job.data?.kind !== 'home-deadline' && job.data?.kind !== 'home-journal') return;
    const id = job.data.focusId;
    if (typeof id !== 'string') return;
    const statuses = job.data.kind === 'home-journal' ? journalStatus : deadlineStatus;
    statuses.set(id, {...statuses.get(id), error});
  }
  async function attempt(key: string, action: () => Promise<void>) {
    try { await action(); return true; } catch { failures.add(key); return false; }
  }
  let changed = false;
  let occupied = snapshot.scheduled.length;
  const replaceDelayed=journal.waiting.filter(({notice})=>journalReady && !retain.has(notice.identifier));
  // Az Android sorában váró, már lejárt riasztás új dátumos ütemezése
  // elvész. Csak bizonyítottan elavult tartalom miatt váltunk azonnalira.
  // A csere szándékát még a régi törlése előtt naplózzuk.
  let canReplace=!snapshot.journalUnreadable;
  if (canReplace && replaceDelayed.length && current()) {
    const intent=new Map(snapshot.journalReceipts?.map(row=>[row.key,row]));
    for (const {key,at} of replaceDelayed) intent.set(key,{key,at,state:'replacing'});
    canReplace=await attempt('journal-replacement',()=>driver.persistJournal([...intent.values()]));
    if (canReplace) for (const row of replaceDelayed) journal.receipts.set(row.key,intent.get(row.key)!);
  }
  for (const actual of snapshot.scheduled) {
    if (!current()) break;
    if (!managed(actual)) continue;
    const wanted = lookup(actual);
    if (delayed.has(actual.identifier) && journalReady && !canReplace) {
      problem(actual,'A várakozó jelzést nem sikerült frissíteni.');
      continue;
    }
    const pending = wanted && typeof wanted.trigger === 'number' && wanted.trigger <= now;
    if (wanted && retain.get(wanted.identifier) === actual.identifier && (pending || keys.has(wanted.identifier))) {
      continue;
    }
    changed = true;
    stale.add(actual.identifier);
    if (await attempt(actual.identifier, () => driver.cancel(actual.identifier))) occupied--;
  }
  for (const actual of snapshot.presented) {
    if (!current()) break;
    if (!managed(actual)) continue;
    const wanted = lookup(actual);
    if (!wanted || !enabled(wanted) || !same(actual, wanted)) {
      if (!await attempt(actual.identifier, () => driver.dismiss(actual.identifier))) {
        problem(actual, 'A régi értesítés nem távolítható el.');
      }
    }
  }
  if (ready && instant && current()) {
    const exists = snapshot.presented.some(n => n.identifier === instantId && same(n, instant));
    if (exists || await attempt(instantId, () => driver.schedule(instant))) {
      for (const r of low) seen.set(r.cycle, now);
    }
  }
  const summary = journal.instant;
  if (journalReady && summary && !snapshot.journalUnreadable && current()) {
    const fresh = journal.alerts.filter(row=>!journal.receipts.has(row.key));
    const visible = snapshot.presented.some(n => n.identifier === summary.identifier && same(n,summary));
    if (visible) {
      for (const row of journal.alerts) {
        const old=journal.receipts.get(row.key);
        journal.receipts.set(row.key,{key:row.key,at:old?.at??now,state:'presented',
          kmThreshold:old?.kmThreshold??journalThreshold(row)});
      }
    } else if (fresh.length) {
      if (await attempt(summary.identifier, () => driver.schedule(summary))) {
        for (const row of fresh) journal.receipts.set(row.key,{
          key:row.key,at:now,state:'submitted',kmThreshold:journalThreshold(row),
        });
      } else {
        for (const row of fresh) journalStatus.set(row.due.plan.id,{error:'Nem sikerült elküldeni az emlékeztetőt.'});
      }
    }
  }
  for (const {notice} of selected) {
    if (!current()) break;
    const key = notice.identifier;
    if (retain.has(key) || (typeof notice.trigger === 'number' && notice.trigger <= clock())) continue;
    if (occupied >= limit) break;
    changed = true;
    if (await attempt(key, () => driver.schedule(notice))) occupied++;
    else {
      // Az Expo a kérés tárolása után állíthatja be az Android riasztását.
      // Elutasított művelet maradékát a következő ellenőrzés se tekintse sikernek.
      rejected.add(key);
      await attempt(key, () => driver.cancel(key));
    }
  }

  // A sikeres Expo-hívás önmagában nem igazolja, hogy a kérés létezik.
  // Változtatás után egyszer visszaolvassuk az egész sort; változatlan
  // állapotnál az induló pillanatkép már elegendő.
  const confirmed = changed ? await driver.verify() : snapshot.scheduled;
  const actualById = new Map(confirmed.map(n => [n.identifier,n]));
  if (canReplace && replaceDelayed.length && current()) {
    // A lekérés és a törlés között az Android akár kézbesíthette már.
    const visible=await (driver.verifyPresented?.() ?? driver.snapshot().then(s=>s.presented));
    for (const {notice,key,at} of replaceDelayed) {
      if (!current()) break;
      const id=notice.identifier;
      if (visible.some(n=>n.identifier===id && (n.trigger===at || n.trigger===null))) {
        journal.receipts.set(key,{key,at,state:'presented'});
      } else if (failures.has(id)) {
        problem(notice,'A korábbi jelzés törlését nem lehetett ellenőrizni.');
      } else if (!actualById.has(id)) {
        const sent=await attempt(id,()=>driver.schedule({...notice,trigger:null}));
        journal.receipts.set(key,{key,at,state:sent?'submitted':'replacing'});
        if (!sent) problem(notice,'A függőben lévő jelzés cseréje nem sikerült. Próbáld újra.');
      }
    }
  }
  for (const key of stale) {
    const actual = actualById.get(key);
    if (!actual) continue;
    const wanted = expected.get(key);
    if (wanted && keys.has(key) && same(actual, wanted)) continue;
    failures.add(key);
    problem(actual, 'A korábbi ütemezés törlése nem sikerült.');
  }
  const accessError = snapshot.access === 'denied' ? 'Engedélyezd a FizRutin értesítéseit a rendszerben.'
    : !ready ? 'Az Otthon értesítési csatornája ki van kapcsolva.' : '';
  if (accessError) {
    for (const d of home.documents.deadlines) {
      if (!d.archived && d.enabled) deadlineStatus.set(d.id,{error:accessError});
    }
  }
  const journalError = !journalReady ? (snapshot.journalAccess ?? snapshot.access) === 'denied'
    ? 'Engedélyezd a FizRutin értesítéseit a rendszerben.' : 'A Napló értesítési csatornája ki van kapcsolva.'
    : snapshot.journalUnreadable ? 'A Napló értesítési előzménye nem olvasható; az azonnali jelzések szünetelnek.' : '';
  if (journalError) {
    for (const d of journal.active) journalStatus.set(d.plan.id,{error:journalError});
  }
  for (const job of available.slice(capacity)) {
    problem(job.notice, 'Egy vagy több későbbi jelzés még vár a közös ütemezési keret miatt.');
  }
  let count = 0;
  const verifiedAt = clock();
  for (const {notice, acknowledge, at, journalKey} of selected) {
    if (typeof notice.trigger === 'number' && notice.trigger <= verifiedAt) continue;
    const actual = actualById.get(retain.get(notice.identifier) ?? notice.identifier);
    if (rejected.has(notice.identifier) || !actual || !same(actual, notice)) {
      failures.add(notice.identifier);
      problem(notice, 'Az ütemezést a rendszer nem igazolta vissza. Próbáld újra az ellenőrzést.');
      continue;
    }
    count++;
    for (const r of acknowledge ?? []) seen.set(r.cycle, at);
    if (journalKey) journal.receipts.set(journalKey,{key:journalKey,at,state:'scheduled'});
    if (notice.data.kind === 'home-deadline' || notice.data.kind === 'home-journal') {
      const statuses = notice.data.kind === 'home-journal' ? journalStatus : deadlineStatus;
      const id = notice.data.focusId!;
      const status = statuses.get(id) ?? {};
      if (!status.next) {
        const date = new Date(at);
        statuses.set(id, {...status, next: dayKey(date) + ' ' + clockFormat.format(date)});
      }
    }
  }
  if (!current()) {
    for (const row of snapshot.receipts) if (!seen.has(row.cycle)) seen.set(row.cycle, row.at);
    for (const row of snapshot.journalReceipts ?? []) if (!journal.receipts.has(row.key)) journal.receipts.set(row.key,row);
  }
  const receipts = Array.from(seen, ([cycle, at]) => ({cycle, at}));
  if (!snapshot.receiptsUnavailable && (receipts.length !== snapshot.receipts.length || receipts.some((row, i) =>
    row.cycle !== snapshot.receipts[i].cycle || row.at !== snapshot.receipts[i].at))) {
    await attempt('receipts', () => driver.persist(receipts));
  }
  const previous = snapshot.journalReceipts ?? [];
  for (const {key,state} of journal.receipts.values()) {
    if (!state || state==='scheduled' || !journal.cycles.has(key)) continue;
    const id=key.split(':',1)[0];
    const status=journalStatus.get(id);
    if (!status?.delivery || key.endsWith(':due')) {
      const step=key.endsWith(':due')?'Esedékesség':'Előjelzés';
      journalStatus.set(id,{...status,delivery:step+' · '+deliveryLabels[state]});
    }
  }
  if (!snapshot.journalUnreadable && (previous.length !== journal.receipts.size ||
    previous.some(row=>{
      const next=journal.receipts.get(row.key);
      return next?.at!==row.at || next.state!==row.state || next.kmThreshold!==row.kmThreshold;
    }))) {
    const rows = [...journal.receipts.values()];
    if (!await attempt('journal-receipts', () => driver.persistJournal(rows))) {
      for (const d of journal.active) {
        const id = d.plan.id;
        journalStatus.set(id,{...journalStatus.get(id),error:'Az értesítés helyi előzménye nem menthető.'});
      }
    }
  }
  const hasWaiting = available.length > capacity || taskReady && tasks?.overflow;
  const messages = [
    accessError,
    journal.active.length && journalError !== accessError ? journalError : '',
    snapshot.receiptsUnavailable ? 'A helyi készletjelzések naplója nem olvasható; az azonnali jelzések szünetelnek.' : '',
    tasks && !taskReady && snapshot.access !== 'denied' ? 'A tételek és emlékeztetők csatornája ki van kapcsolva.' : '',
    failures.size ? failures.size + ' értesítési hiba. Próbáld újra az ellenőrzést.' : '',
    hasWaiting ? 'A kereten kívüli későbbi jelzések megnyitáskor kerülhetnek sorra.' : '',
    ready && rolling ? 'A napi összesítő 30 napos ablaka megnyitáskor frissül.' : '',
  ].filter(Boolean);
  return {
    status: [count + ' ellenőrzött ütemezés.', ...messages].join(' '),
    warning: !!messages.length,
    deadlineStatus, journalStatus,
  };
}
