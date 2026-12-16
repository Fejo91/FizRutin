import type { Deadline } from './deadlines';
import type { Home } from './ledger';
import { stockAlerts } from './stockModel';
import { dayKey } from './types';

type Destination = { page: 'requests' | 'deadlines'; focusId?: string; filter?: string };
export function homeNotificationTarget(data?: Record<string, unknown>): Destination | null {
  const key = typeof data?.focusId === 'string' && data.focusId.trim() ? data.focusId : undefined;
  if (data?.kind === 'home-deadline' && key) return { page: 'deadlines', focusId: key };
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
  data: {kind: 'home-stock' | 'home-deadline'; focusId?: string};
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
  scheduled: Observed[];
  presented: Observed[];
  receipts: StockReceipt[];
  budapestDevice: boolean;
};
export type AlertDriver = {
  snapshot: () => Promise<Snapshot>;
  cancel: (identifier: string) => Promise<void>;
  dismiss: (identifier: string) => Promise<void>;
  schedule: (notice: Notice) => Promise<void>;
  persist: (receipts: StockReceipt[]) => Promise<void>;
};
export type AlertStatus = {status: string; warning: boolean};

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
  return actual.title === wanted.title && actual.body === wanted.body &&
    actual.data?.kind === wanted.data.kind && actual.data.focusId === wanted.data.focusId &&
    actual.trigger === wanted.trigger && actual.channel === channelId;
}

type Candidate = {
  at: number;
  notice: Notice;
  acknowledge?: StockRow[];
};
function candidates(home: Home, now: number, snapshot: Snapshot) {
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
      if (at > now || past.has(prefix + d.id + ':' + days)) add({at, notice: deadlineNotice(d, days, at)});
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
      add({at: now + 1, notice: stockNotice(dailyId, rows, time)});
    } else {
      // Az Android napi triggerének nincs kezdőnapja, és a telefon zónáját
      // követi. Halasztás vagy utazás esetén pontos naptári napokat adunk át.
      rolling = true;
      const from = Date.parse(first + 'T00:00:00Z');
      for (let i = 0; i < 30 && from + i * dayMs <= Date.UTC(9999,11,31); i++) {
        const key = new Date(from + i * dayMs).toISOString().slice(0,10);
        const at = budapestTime(key, time);
        const active = rows.filter(r => !r.deferredUntil || r.deferredUntil <= key);
        add({at, notice: stockNotice(dailyId + ':' + key, active, at)});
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
      if (at > now) add({at, notice, acknowledge: group});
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
      if (current.some(r => !seen.has(r.cycle))) instant = notice;
    }
  }
  return {queue, expected, seen, instant, current, rolling};
}

// Saját, konzervatív keret. A fizetési emlékeztetőket és a bevásárlólistát
// soha nem töröljük. Az időrendben közelebbi jelzések élveznek elsőbbséget.
export const homeLimit = 96;
export async function syncAlerts(
  home: Home, driver: AlertDriver, force = false, clock = Date.now, current = () => true,
): Promise<AlertStatus> {
  const snapshot = await driver.snapshot();
  const now = clock();
  const {queue, expected, seen, instant, current: low, rolling} = candidates(home, now, snapshot);
  const scheduled = new Map(snapshot.scheduled.map(n => [n.identifier, n]));
  const others = snapshot.scheduled.filter(n => !n.identifier.startsWith(prefix)).length;
  const capacity = Math.max(0, Math.min(homeLimit, 240 - others));
  const ready = snapshot.access === 'ready';
  const selected = queue.sort((a,b) => a.at - b.at || a.notice.identifier.localeCompare(b.notice.identifier))
    .slice(0, capacity);
  const selectedKeys = new Set(selected.map(job => job.notice.identifier));
  let failed = 0, count = 0;
  async function attempt(action: () => Promise<void>) {
    try { await action(); return true; } catch { failed++; return false; }
  }
  for (const actual of snapshot.scheduled) {
    if (!current()) break;
    if (!actual.identifier.startsWith(prefix)) continue;
    const wanted = expected.get(actual.identifier);
    // Egy ma esedékes, az Android által késleltetett, még sorban álló
    // riasztást nem küldünk ki újra, és nem töröljük az ellenőrzéskor.
    const pending = wanted && typeof wanted.trigger === 'number' && wanted.trigger <= now;
    if (!ready || !wanted || (!selectedKeys.has(actual.identifier) && !pending) || !same(actual, wanted)) {
      await attempt(() => driver.cancel(actual.identifier));
      scheduled.delete(actual.identifier);
    }
  }
  for (const actual of snapshot.presented) {
    if (!current()) break;
    if (!actual.identifier.startsWith(prefix)) continue;
    const wanted = expected.get(actual.identifier);
    if (!ready || !wanted || !same(actual, wanted)) await attempt(() => driver.dismiss(actual.identifier));
  }
  if (ready && instant && current()) {
    const exists = snapshot.presented.some(n => n.identifier === instantId && same(n, instant));
    if (exists || await attempt(() => driver.schedule(instant))) {
      for (const r of low) seen.set(r.cycle, now);
    }
  }
  if (ready) for (const {notice, acknowledge, at} of selected) {
    if (!current()) break;
    if (typeof notice.trigger === 'number' && notice.trigger <= clock()) continue;
    if ((!force && scheduled.has(notice.identifier)) || await attempt(() => driver.schedule(notice))) {
      count++;
      for (const r of acknowledge ?? []) seen.set(r.cycle, at);
    }
  }
  // Megszakított ellenőrzéskor a soron következő futásnak még szüksége
  // lehet a korábban ütemezett, későbbi jelzések nyugtáira.
  if (!current()) {
    for (const row of snapshot.receipts) if (!seen.has(row.cycle)) seen.set(row.cycle, row.at);
  }
  const receipts = Array.from(seen, ([cycle, at]) => ({cycle, at}));
  if (JSON.stringify(receipts) !== JSON.stringify(snapshot.receipts)) await attempt(() => driver.persist(receipts));
  const warning = snapshot.access === 'denied' ? 'Engedélyezd a FizRutin értesítéseit az Androidon.'
    : snapshot.access === 'disabled' ? 'Az Otthon értesítési csatornája ki van kapcsolva.'
    : failed ? failed + ' művelet nem sikerült. Próbáld újra az értesítések felépítését.'
    : queue.length > capacity ? 'A keret miatt ' + (queue.length - capacity) +
      ' későbbi jelzés még várakozik. Nyisd meg rendszeresen az alkalmazást.'
    : '';
  return {
    status: [ready ? count + ' ütemezett értesítés.' : '', warning,
      ready && rolling ? 'A napi összesítő 30 napos ablaka megnyitáskor frissül.' : ''].filter(Boolean).join(' '),
    warning: !!warning || rolling,
  };
}
