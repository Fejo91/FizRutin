import { dayKey, validDay } from '../home/types';
import { daysLeft as dayDistance } from '../home/deadlines';

export type Garage = { vehicles: Vehicle[]; plans: ServicePlan[]; entries: ServiceEntry[] };

export type Vehicle = {
  id: string;
  kind?: 'vehicle' | 'general';
  name: string;
  plate?: string;
  km?: number;
  asOf?: string;
  // Csak ténylegesen automatikus emeléskor. Egy korábbi kézi leolvasás
  // értékét és napját közös javításkor sem szabad felülírni.
  readingSource?: { entryId:string; previousKm:number; previousDay:string };
  note?: string;
  archived: boolean;
};

export type ServicePlan = {
  id: string;
  vehicleId: string;
  title: string;
  firstDue?: string;
  firstKm?: number;
  everyKm?: number;
  everyMonths?: number;
  warnKm: number;
  warnDays: number;
  enabled: boolean;
  archived: boolean;
  note?: string;
  discreet?: boolean;
};

export type ServiceEntry = {
  id: string;
  vehicleId: string;
  planId?: string;
  title: string;
  date: string;
  km?: number;
  note?: string;
  cost?: number;
  booked?: boolean;
  workshop?: string;
};

export type ServiceDue = {
  plan: ServicePlan;
  vehicle: Vehicle;
  last?: ServiceEntry;
  dueKm?: number;
  dueDate?: string;
  kmLeft?: number;
  daysLeft?: number;
  status: 'unknown' | 'ok' | 'soon' | 'due';
};

export function emptyGarage(): Garage {
  return { vehicles: [], plans: [], entries: [] };
}

export function kmText(km: number): string {
  return String(km).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' km';
}

const maxKm = 99_999_999;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, length: number, optional = false) {
  if (value === undefined) return optional;
  return typeof value === 'string' && value.length <= length && (optional || !!value.trim());
}

function integer(value: unknown, minimum = 0, maximum = maxKm) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function indexRows<T extends { id: string }>(rows: T[], max: number, label: string) {
  check(Array.isArray(rows) && rows.length <= max, 'Érvénytelen vagy túl hosszú lista: ' + label + '.');
  const index = new Map<string, T>();
  for (const row of rows) {
    check(object(row) && typeof row.id === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(row.id)
      && !index.has(row.id), 'Hiányzó, hibás vagy ismételt azonosító: ' + label + '.');
    index.set(row.id, row);
  }
  return index;
}

function checkVehicle(v: Vehicle, today: string) {
  check(v.kind === undefined || v.kind === 'vehicle' || v.kind === 'general', 'Ismeretlen naplótípus.');
  check(text(v.name, 120), 'Adj nevet a naplónak, legfeljebb 120 karakterrel.');
  check(typeof v.archived === 'boolean' && text(v.note, 2000, true), 'Hibás naplóadat vagy túl hosszú megjegyzés.');
  if (v.kind === 'general') {
    check(v.km === undefined && v.asOf === undefined && v.plate === undefined && v.readingSource === undefined,
      'Általános naplóhoz nem tartozhat rendszám vagy kilométeróra.');
  } else {
    check(text(v.plate, 24, true), 'A rendszám legfeljebb 24 karakter lehet.');
    check(integer(v.km), 'A kilométeróra állása 0 és 99 999 999 közötti egész szám legyen.');
    check(validDay(v.asOf) && v.asOf <= today, 'Az óraállás napja mai vagy korábbi érvényes dátum legyen.');
    if (v.readingSource!==undefined) {
      const source=v.readingSource;
      check(object(source) && typeof source.entryId==='string' && integer(source.previousKm,0,v.km) &&
        validDay(source.previousDay) && source.previousDay<=v.asOf,'Hibás óraállás-előzmény.');
    }
  }
}

function checkPlan(plan: ServicePlan, vehicle: Vehicle) {
  check(text(plan.title, 160), 'Add meg a terv nevét, legfeljebb 160 karakterrel.');
  check(text(plan.note, 2000, true) && typeof plan.enabled === 'boolean' && typeof plan.archived === 'boolean'
    && (plan.discreet === undefined || typeof plan.discreet === 'boolean'), 'Hibás tervadat vagy túl hosszú megjegyzés.');
  check(plan.firstDue !== undefined || plan.firstKm !== undefined || plan.everyKm !== undefined || plan.everyMonths !== undefined,
    'Adj meg határidőt, kilométerhatárt vagy ismétlődési ciklust.');
  check(plan.firstDue === undefined || validDay(plan.firstDue), 'Az első határidő 1900 és 9999 közötti érvényes dátum legyen.');
  check(plan.firstKm === undefined || (vehicle.kind !== 'general' && integer(plan.firstKm)),
    'Kilométerhatár csak járműhöz adható, 0 és 99 999 999 közötti egész számmal.');
  check(plan.everyMonths === undefined || integer(plan.everyMonths, 1, 1200), 'A ciklus 1–1200 egész hónap lehet.');
  check(plan.everyKm === undefined || (vehicle.kind !== 'general' && integer(plan.everyKm, 1)),
    'Kilométerciklus csak járműhöz adható, pozitív egész számmal.');
  check(integer(plan.warnKm) && integer(plan.warnDays, 0, 3660),
    'Az előjelzés nemnegatív egész szám legyen, legfeljebb 3660 nap vagy 99 999 999 km.');
}

function checkEntry(entry: ServiceEntry, vehicle: Vehicle, plan: ServicePlan | undefined, today: string) {
  check(text(entry.title, 160), 'Adj nevet a bejegyzésnek, legfeljebb 160 karakterrel.');
  check(text(entry.note, 2000, true) && text(entry.workshop, 160, true), 'Túl hosszú vagy hibás megjegyzés, helyszín.');
  check(entry.date === '' ? entry.km !== undefined : validDay(entry.date) && entry.date <= today,
    'Adj meg érvényes, nem jövőbeli dátumot vagy ismert óraállást.');
  check(entry.km === undefined || (vehicle.kind !== 'general' && integer(entry.km)),
    'Kilométer csak járműhöz rögzíthető, 0 és 99 999 999 közötti egész számmal.');
  check(!(plan?.everyKm || plan?.firstKm !== undefined) || entry.km !== undefined,
    'Kilométeralapú terv minden teljesítéséhez rögzíts óraállást.');
  check(!(plan?.everyMonths || plan?.firstDue) || entry.date !== '',
    'Időalapú terv minden teljesítéséhez rögzíts dátumot.');
  if (plan?.everyMonths) {
    check(Number(entry.date.slice(0, 4)) * 12 + Number(entry.date.slice(5, 7)) + plan.everyMonths <= 10000 * 12,
      'A következő határidő 9999 utánra esne.');
  }
  check(entry.cost === undefined || integer(entry.cost, 0, Number.MAX_SAFE_INTEGER),
    'A költséget egész forintban, nemnegatív számmal add meg.');
  check(entry.booked === undefined || typeof entry.booked === 'boolean', 'Érvénytelen könyvelési jelzés.');
  check(!entry.booked || (entry.date && entry.cost && entry.cost > 0),
    'Könyvelni csak dátummal és pozitív költséggel lehet.');
}

// A napokon belüli sorrendet csak az óraállás mutatja. Az ismeretlen
// dátumú előzménynek nincs kitalált napja, de az óra felső határa rá is él.
function checkOdometer(vehicle: Vehicle, readings: ServiceEntry[]) {
  readings.sort((a, b) => a.date === b.date ? a.km! - b.km! : a.date < b.date ? -1 : 1);
  let previousKm = 0;
  for (const reading of readings) {
    check(reading.km! <= vehicle.km!, 'A korábbi bejegyzés meghaladja a jelenlegi óraállást.');
    if (!reading.date) continue;
    check(reading.date <= vehicle.asOf!, 'Az utolsó kilométeres bejegyzés későbbi az óraállás dátumánál.');
    check(reading.km! >= previousKm, 'A kilométeróra a napló időrendjében nem csökkenhet.');
    previousKm = reading.km!;
  }
}

// A modell változatlan pillanatképekkel dolgozik. Az import és az explicit
// ellenőrzés mindig végigvizsgálja az adatokat. Egy mentés eredményét csak a
// saját, azonnali tranzakciójában használjuk fel újabb teljes ellenőrzés nélkül.
const verified = new WeakMap<Garage,string>();
const sourceState = new WeakMap<Garage,WeakSet<Garage>>();

export function validateGarage(value: unknown, today = dayKey()): Garage {
  check(object(value) && validDay(today), 'Érvénytelen naplóadat.');
  const garage = value as Garage;
  const vehicles = indexRows(garage.vehicles, 10000, 'napló');
  const plans = indexRows(garage.plans, 50000, 'terv');
  const entries=indexRows(garage.entries, 500000, 'bejegyzés');
  const plates = new Set<string>();
  for (const vehicle of garage.vehicles) {
    checkVehicle(vehicle, today);
    if (vehicle.readingSource) {
      const from=entries.get(vehicle.readingSource.entryId);
      check(from && from.vehicleId===vehicle.id && from.date===vehicle.asOf && from.km===vehicle.km,
        'Az óraállás forrása nem egyezik a naplóbejegyzéssel.');
    }
    if (!vehicle.archived && vehicle.plate) {
      const key = vehicle.plate.toUpperCase().replace(/[\s-]/g, '');
      check(key && !plates.has(key), 'Hiányos vagy már használt rendszám.');
      plates.add(key);
    }
  }
  for (const plan of garage.plans) {
    const vehicle = vehicles.get(plan.vehicleId);
    check(vehicle, 'A tervhez tartozó napló nem található.');
    checkPlan(plan, vehicle);
  }
  const byVehicle = new Map<string, ServiceEntry[]>();
  const completedOnce = new Set<string>();
  for (const entry of garage.entries) {
    check(!plans.has(entry.id), 'A terv és a bejegyzés azonosítója nem egyezhet meg.');
    const vehicle = vehicles.get(entry.vehicleId);
    check(vehicle, 'A bejegyzéshez tartozó napló nem található.');
    const plan = entry.planId !== undefined ? plans.get(entry.planId) : undefined;
    check(entry.planId === undefined || plan?.vehicleId === vehicle.id, 'A megadott terv nem ehhez a naplóhoz tartozik.');
    checkEntry(entry, vehicle, plan, today);
    if (plan && !plan.everyKm && !plan.everyMonths) {
      check(!completedOnce.has(plan.id), 'Egyszeri tervhez csak egy teljesítés tartozhat.');
      completedOnce.add(plan.id);
    }
    if (entry.km !== undefined) {
      const rows = byVehicle.get(vehicle.id);
      if (rows) rows.push(entry);
      else byVehicle.set(vehicle.id, [entry]);
    }
  }
  for (const [id, rows] of byVehicle) checkOdometer(vehicles.get(id)!, rows);
  if (verified.has(garage)) {
    // Explicit újraellenőrzéskor (pl. import) nem hagyatkozunk az
    // esetleg újratöltött pillanatkép korábbi számításaira.
    dueCache.delete(garage);
    factCache.delete(garage.entries);
  }
  verified.set(garage,today);
  return garage;
}

function transition(previous:Garage,next:Garage,today:string) {
  verified.set(next,today);
  sourceState.set(next,new WeakSet([previous]));
  return next;
}

export function validateTransition(previous:Garage,next:Garage,today=dayKey()) {
  if (sourceState.get(next)?.has(previous) && verified.get(next)===today) {
    sourceState.delete(next);
    return next;
  }
  return validateGarage(next,today);
}

function replace<T extends {id: string}>(array: T[], next: T) {
  const pos = array.findIndex(row => row.id === next.id);
  if (pos < 0) return [next, ...array];
  const result = array.slice();
  result[pos] = next;
  return result;
}

export function saveVehicle(g: Garage, vehicle: Vehicle, today = dayKey(), correction = false, metadataOnly=false): Garage {
  const old = g.vehicles.find(v => v.id === vehicle.id);
  check(!old || (old.kind ?? 'vehicle') === (vehicle.kind ?? 'vehicle'), 'A napló típusa nem módosítható.');
  // A kézi leolvasás önálló forrás, egyező értéknél is. A név, megjegyzés
  // vagy archív állapot változtatása nem számít új leolvasásnak.
  const keep=metadataOnly && old && old.asOf===vehicle.asOf && old.km===vehicle.km;
  const origin=keep ? old.readingSource : undefined;
  if (vehicle.readingSource!==origin) {
    vehicle={...vehicle};
    if (origin) vehicle.readingSource=origin;
    else delete vehicle.readingSource;
  }
  if (old && old.kind !== 'general' && !correction) {
    check(vehicle.km! >= old.km! && vehicle.asOf! >= old.asOf!,
      'Alacsonyabb vagy korábbi óraállás csak külön megerősített javítással menthető.');
  }
  const next={...g,vehicles:replace(g.vehicles,vehicle)};
  // A változatlan járműazonosító, rendszám és archív állapot mellett a
  // monoton növekvő óraállás nem érvényteleníthet egy korábbi bejegyzést.
  if (old && old.kind!=='general' && old.plate===vehicle.plate && old.archived===vehicle.archived &&
      vehicle.km!>=old.km! && vehicle.asOf!>=old.asOf! && verified.get(g)===today) {
    checkVehicle(vehicle,today);
  } else validateGarage(next,today);
  return transition(g,next,today);
}

export function savePlan(g: Garage, plan: ServicePlan): Garage {
  const old = g.plans.find(p => p.id === plan.id);
  check(!old || old.vehicleId === plan.vehicleId, 'A terv nem helyezhető át másik naplóba.');
  check(!old || (!old.everyKm && !old.everyMonths) || plan.everyKm || plan.everyMonths ||
    !g.entries.some(e=>e.planId===plan.id),
    'A már elvégzett ismétlődő tervet archiváld, az egyszeri jövőbeli célt új tervként add meg.');
  const vehicle = g.vehicles.find(v => v.id === plan.vehicleId);
  check(vehicle && !vehicle.archived, 'A tervhez aktív napló szükséges.');
  const today=dayKey();
  return transition(g,validateGarage({...g, plans:replace(g.plans,plan)},today),today);
}

// Üresre törölt ciklusnál a korábban bekapcsolt előzmény nem számít
// teljesítésnek. A rejtett űrlap tartalmát se validáljuk ilyenkor.
export function initialPlanEntry(plan:ServicePlan, withLast:boolean, create:()=>ServiceEntry) {
  return withLast && (plan.everyMonths || plan.everyKm) ? create() : undefined;
}

export function canCorrectReading(vehicle:Vehicle,old:ServiceEntry,entry:ServiceEntry):boolean {
  const source=vehicle.readingSource;
  return !!source && source.entryId===old.id && old.id===entry.id &&
    vehicle.id===old.vehicleId && vehicle.id===entry.vehicleId &&
    vehicle.asOf===old.date && vehicle.km===old.km && entry.km!==undefined &&
    entry.km<vehicle.km! && entry.km>=source.previousKm && entry.date>=source.previousDay;
}

function independent(vehicle:Vehicle) {
  const result={...vehicle};
  delete result.readingSource;
  return result;
}

export function saveEntry(g: Garage, entry: ServiceEntry, today = dayKey(), correctReading=false): Garage {
  const old = g.entries.find(e => e.id === entry.id);
  check(!old || old.vehicleId === entry.vehicleId, 'A bejegyzés nem helyezhető át másik naplóba.');
  const vehicle = g.vehicles.find(v => v.id === entry.vehicleId);
  check(vehicle && !vehicle.archived, 'A bejegyzéshez aktív napló szükséges.');
  if (entry.planId !== undefined) {
    const plan = g.plans.find(p => p.id === entry.planId);
    check(plan && plan.vehicleId === vehicle.id && (!plan.archived || plan.id === old?.planId),
      'Válassz a napló aktív tervei közül.');
  }
  let vehicles = g.vehicles;
  const source=vehicle.readingSource?.entryId===entry.id ? vehicle.readingSource : undefined;
  if (correctReading) {
    check(old && canCorrectReading(vehicle,old,entry),
      'Az aktuális óraállás már nem javítható ezzel a bejegyzéssel. Ellenőrizd a jármű leolvasásait.');
    vehicles=replace(vehicles,{...vehicle,km:entry.km,asOf:entry.date});
  } else if (vehicle.kind !== 'general' && entry.km !== undefined && entry.date && entry.date >= vehicle.asOf!) {
    if (entry.date > vehicle.asOf!) {
      check(entry.km >= vehicle.km!, 'Az újabb bejegyzés óraállása kisebb a korábban rögzítettnél.');
    }
    if (entry.date > vehicle.asOf! || entry.km > vehicle.km!) {
      const readingSource=source ?? {entryId:entry.id,previousKm:vehicle.km!,previousDay:vehicle.asOf!};
      vehicles = replace(vehicles, {...vehicle, km: entry.km, asOf: entry.date,readingSource});
    }
  }
  if (vehicles===g.vehicles && source && (entry.km!==vehicle.km || entry.date!==vehicle.asOf)) {
    vehicles=replace(vehicles,independent(vehicle));
  }
  return transition(g,validateGarage({...g, vehicles, entries: replace(g.entries, entry)}, today),today);
}

export function removeEntry(g: Garage, id: string): Garage {
  const entries = g.entries.filter(e => e.id !== id);
  check(entries.length !== g.entries.length, 'A bejegyzés már nem található.');
  // A mai óraállás az előzmény törlésével nem csökken.
  const source=g.vehicles.find(v=>v.readingSource?.entryId===id);
  return {...g,entries,vehicles:source?replace(g.vehicles,independent(source)):g.vehicles};
}

function plusMonths(date: string, count: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + count;
  const day = Math.min(Number(date.slice(8)), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

function newer(entry: ServiceEntry, last: ServiceEntry, byKm: boolean) {
  if (byKm && entry.km !== last.km) return (entry.km??-1) > (last.km??-1);
  if (entry.date !== last.date) return entry.date > last.date;
  return (entry.km ?? -1) > (last.km ?? -1);
}

// A bejegyzések listája csak bejegyzésváltozáskor cserélődik. A kétféle
// sorrendet egyszerre indexeljük: a terv típusváltásakor sem marad elavult
// az utolsó elvégzés, ha valamelyik km-előzmény dátum nélküli volt.
function collectFacts(entries: ServiceEntry[]) {
  const entryCounts=new Map<string,number>(), historyCounts=new Map<string,number>();
  const byKm=new Map<string,ServiceEntry>(), byDate=new Map<string,ServiceEntry>();
  for (const entry of entries) {
    entryCounts.set(entry.vehicleId,(entryCounts.get(entry.vehicleId)??0)+1);
    if (!entry.planId) continue;
    const id=entry.planId;
    historyCounts.set(id,(historyCounts.get(id)??0)+1);
    const km=byKm.get(id), date=byDate.get(id);
    if (!km || newer(entry,km,true)) byKm.set(id,entry);
    if (!date || newer(entry,date,false)) byDate.set(id,entry);
  }
  return {entryCounts,historyCounts,byKm,byDate,length:entries.length};
}

const factCache=new WeakMap<ServiceEntry[], ReturnType<typeof collectFacts>>();
const dueCache=new WeakMap<Garage,{today:string;rows:ServiceDue[]}>();

export function entryFacts(entries:ServiceEntry[]) {
  const cached=factCache.get(entries);
  if (cached?.length===entries.length) return cached;
  const facts=collectFacts(entries);
  factCache.set(entries,facts);
  return facts;
}

export function serviceDues(g: Garage, today: string): ServiceDue[] {
  // Csak a validált, változatlan modellre érvényes. Szerkesztés, napváltás,
  // visszavonás vagy újraolvasás automatikusan a megfelelő képet adja.
  const cached=dueCache.get(g);
  if (cached?.today===today) return cached.rows;
  const vehicles = new Map(g.vehicles.map(v => [v.id, v]));
  const stable=verified.has(g);
  const facts=stable ? entryFacts(g.entries) : collectFacts(g.entries);
  const result: ServiceDue[] = [];
  for (const plan of g.plans) {
    const vehicle = vehicles.get(plan.vehicleId);
    if (plan.archived || !vehicle || vehicle.archived) continue;
    const last = (plan.everyKm ? facts.byKm : facts.byDate).get(plan.id);
    if (last && !plan.everyKm && !plan.everyMonths) continue;
    const dueKm = !last ? plan.firstKm : plan.everyKm ? last.km! + plan.everyKm : undefined;
    const dueDate = !last ? plan.firstDue : plan.everyMonths ? plusMonths(last.date, plan.everyMonths) : undefined;
    const kmLeft = dueKm !== undefined ? dueKm - vehicle.km! : undefined;
    const daysLeft = dueDate ? dayDistance(dueDate, today) : undefined;
    // Mindig a hamarabb elért határ számít. Az enabled csak az értesítést vezérli.
    const due = (kmLeft !== undefined && kmLeft <= 0) || (daysLeft !== undefined && daysLeft <= 0);
    const soon = (kmLeft !== undefined && kmLeft <= plan.warnKm) || (daysLeft !== undefined && daysLeft <= plan.warnDays);
    const status = dueKm === undefined && dueDate === undefined ? 'unknown' : due ? 'due' : soon ? 'soon' : 'ok';
    result.push({ plan, vehicle, last, dueKm, dueDate, kmLeft, daysLeft, status });
  }
  if (stable) dueCache.set(g,{today,rows:result});
  return result;
}
