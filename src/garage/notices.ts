import { kmText, serviceDues, type Garage, type ServiceDue } from './model';
import type { Candidate, Notice, Observed } from '../home/alerts';

export const journalChannel = 'maintenance';
const prefix = 'fizrutin-home:journal:';
const summaryId = prefix + 'now';
type Stage = 'soon' | 'due';
type Reminder = { due: ServiceDue; stage: Stage; key: string };
export type JournalReceipt = { key: string; at: number; kmThreshold?: number };
type ToTime = (date: string, time: string, days?: number) => number;

// Egy cikluson belül ugyanazt a két fokozatot érheti el az óraállás és
// a naptár. A név, jegyzet, pillanatnyi km, illetve a figyelmeztetési
// távolság szerkesztése önmagában nem keletkeztet új ciklust.
function reminder(due: ServiceDue, stage: Stage): Reminder {
  const key = [due.plan.id, due.last?.id, due.dueDate, due.dueKm, stage].join(':');
  return {due, stage, key};
}

// Az azonnali jelzés kiváltásakor érvényes határ. Így az előjelzés
// távolságának átírása önmagában nem törli a korábbi nyugtát.
export function journalThreshold({due,stage}:Reminder) {
  if (due.dueKm===undefined) return undefined;
  const threshold=due.dueKm-(stage==='soon'?due.plan.warnKm:0);
  return due.vehicle.km!==undefined && due.vehicle.km>=threshold ? threshold : undefined;
}

function message({due,stage}: Reminder, at: number | null): Notice {
  const {plan,vehicle,last,dueDate,dueKm} = due;
  const record = last && [last.date,last.km === undefined ? undefined : kmText(last.km)].filter(Boolean).join(' · ');
  const previous = record ? ' Legutóbb: ' + record + '.' : '';
  const limit = [dueDate, dueKm === undefined ? undefined : kmText(dueKm)].filter(Boolean).join(' vagy ');
  const dueText = stage === 'due' ? 'Esedékes' : 'Hamarosan esedékes';
  return {
    identifier: at === null ? summaryId : prefix + plan.id + ':' + stage,
    title: plan.discreet ? 'FizRutin · Napló' : vehicle.name + ' · ' + plan.title,
    body: plan.discreet ? 'Nézd meg a teendőidet a Naplóban.' : dueText + ': ' + limit + '.' + previous,
    data: {kind:'home-journal', focusId:plan.id},
    trigger: at,
  };
}

function summary(rows: Reminder[]): Notice | undefined {
  if (!rows.length) return;
  // Akkor is felismerhető a már kirakott összesítő, ha az alkalmazás
  // a megjelenítés és a helyi nyugta mentése között zárult be. A kulcsot
  // nem tesszük az értesítésbe: dátum és kilométerhatár is lehet benne.
  let version = 2166136261;
  for (const key of rows.map(r => r.key).sort()) {
    for (let i=0; i<key.length; i++) version = Math.imul(version ^ key.charCodeAt(i),16777619);
    version = Math.imul(version,16777619);
  }
  const identifier = summaryId + ':' + (version >>> 0).toString(36);
  if (rows.length === 1) return {...message(rows[0],null),identifier};
  const due = rows.filter(r => r.stage === 'due').length;
  return {
    identifier, title:'FizRutin · Napló',
    body: rows.some(r => r.due.plan.discreet)
      ? 'Több tennivalód van. Nyisd meg a Naplót.'
      : [due && due+' esedékes',rows.length > due && (rows.length-due)+' közelgő'].filter(Boolean).join(' · ')+' terv',
    data:{kind:'home-journal', all:true}, trigger:null,
  };
}

export function journalNotices(
  garage: Garage | undefined, today: string, now: number, toTime: ToTime,
  stored: JournalReceipt[], visible: Observed[], scheduled: Observed[],
) {
  const active = garage ? serviceDues(garage,today).filter(d => d.plan.enabled && d.status !== 'unknown') : [];
  const jobs: Candidate[] = [];
  const sent = new Map<string,number>();
  const thresholds = new Map<string,number>();
  const alerts: Reminder[] = [];
  const previous = new Map(stored.map(r=>[r.key,r.at]));
  const device = new Map([...scheduled,...visible].map(n=>[n.identifier,n.trigger]));
  const live = new Set(garage?.plans.map(p=>p.id));
  const cycles = new Set(active.flatMap(d => [reminder(d,'soon').key,reminder(d,'due').key]));
  // Az elküldött jelzés nyugtáját kikapcsoláskor / archiváláskor is
  // megtartjuk. A jövőbeli, lemondott ütemezést viszont nem.
  for (const {key,at,kmThreshold} of stored) {
    if (kmThreshold!==undefined) thresholds.set(key,kmThreshold);
    if (at <= now && live.has(key.split(':',1)[0]) &&
        (cycles.has(key) || at >= now - 60 * 86400000)) sent.set(key,at);
  }
  for (const due of active) {
    const {plan,dueDate,kmLeft} = due;
    const kmDue = kmLeft !== undefined && kmLeft <= 0;
    const kmSoon = kmLeft !== undefined && kmLeft <= plan.warnKm;
    const dueAt = dueDate ? toTime(dueDate,'09:00') : undefined;
    const dateDue = dueAt !== undefined && dueAt <= now;
    const dueKey = reminder(due,'due').key;
    // Egy hibás km miatt korábban elküldött értesítést csak akkor
    // élesítünk újra, ha már egyik feltétele sem igaz. A dátum alapján
    // jogosan kézbesített jelzést, más tervet és más ciklust nem érintünk.
    if (due.dueKm!==undefined && due.vehicle.km!==undefined) {
      for (const stage of ['due','soon'] as const) {
        const key=reminder(due,stage).key;
        const receipt=sent.get(key);
        if (receipt===undefined) continue;
        const days=stage==='due'?0:plan.warnDays;
        const at=dueDate && (stage==='due' || days>0) ? toTime(dueDate,'09:00',days) : undefined;
        if ((at!==undefined && at<=now) || (stage==='soon'?kmSoon:kmDue)) continue;
        const threshold=thresholds.get(key);
        // Régi nyugta: a pontos km-határ a kulcsban van, az akkori
        // előjelzési távolság viszont ismeretlen, arra nem következtetünk.
        if (threshold!==undefined ? due.vehicle.km<threshold :
            stage==='due' && (dueAt===undefined || receipt<dueAt)) {
          sent.delete(key);
          thresholds.delete(key);
        }
      }
    }
    const reached = kmDue || dateDue || sent.has(dueKey);
    for (const stage of ['due','soon'] as const) {
      if (stage === 'soon' && (reached || due.daysLeft === 0)) continue;
      const row = reminder(due,stage);
      const days = stage === 'due' ? 0 : plan.warnDays;
      const at = dueDate && (stage === 'due' || days > 0) ? toTime(dueDate,'09:00',days) : undefined;
      const kmReached = stage === 'due' ? kmDue : kmSoon;
      if (at !== undefined) {
        const notice = message(row,at);
        const onDevice = device.get(notice.identifier) === at;
        if (at <= now && (previous.get(row.key) === at || onDevice)) {
          // Az igazolt ütemezés vagy még a rendszerben várakozik, vagy
          // már elsült. Egyik esetben sem küldünk azonnali másolatot.
          sent.set(row.key,at);
          if (onDevice) jobs.push({notice,at,priority:2*days,journalKey:row.key});
          continue;
        }
        if (at > now && !kmReached && !sent.has(row.key)) {
          jobs.push({notice,at,priority:2*days,journalKey:row.key});
        }
      }
      if (kmReached || (stage === 'due' && dateDue)) alerts.push(row);
    }
  }
  return {active,jobs,sent,thresholds,alerts,instant:summary(alerts)};
}
