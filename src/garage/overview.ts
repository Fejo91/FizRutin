import { kmText, serviceDues, type Garage, type ServiceDue, type ServiceEntry } from './model';

export type JournalRow = {id:string;title:string;date?:string;detail:string;past:boolean;status?:ServiceDue['status']};

function lastDetails(row:ServiceEntry) {
  return [row.date, row.km===undefined ? undefined : kmText(row.km)].filter(Boolean).join(' · ');
}

function planned({plan,vehicle,last,dueDate,dueKm,kmLeft,status}:ServiceDue):JournalRow {
  const target = dueKm===undefined ? '' : kmText(dueKm) + (kmLeft===undefined ? '' :
    kmLeft===0 ? ' · elérve' : ' · '+kmText(Math.abs(kmLeft))+(kmLeft<0 ? ' túllépés' : ' hátra'));
  const detail = [[dueDate,target].filter(Boolean).join(' vagy '),
    last && 'Legutóbb: '+lastDetails(last)].filter(Boolean).join('\n');
  return {id:plan.id, title:vehicle.name+' · '+plan.title,date:dueDate,detail,status,past:false};
}

const pastCache=new WeakMap<ServiceEntry[],{names:string; months:Map<string,JournalRow[]>}>();
function pastMonths({entries,vehicles}:Garage) {
  const names=JSON.stringify(vehicles.map(v=>[v.id,v.name]));
  const cached=pastCache.get(entries);
  if (cached?.names===names) return cached.months;
  const topics=new Map(vehicles.map(v=>[v.id,v]));
  const months=new Map<string,JournalRow[]>();
  for (const entry of entries) {
    // A könyvelt bejegyzés a normál költéskártyáról nyílik meg.
    if (!entry.date || entry.booked) continue;
    const topic = topics.get(entry.vehicleId);
    if (!topic) continue;
    const month=entry.date.slice(0,7);
    if (!months.has(month)) months.set(month,[]);
    months.get(month)!.push({id:entry.id,date:entry.date,title:topic.name+' · '+entry.title,detail:lastDetails(entry),past:true});
  }
  for (const list of months.values()) list.sort((a,b)=>a.date!.localeCompare(b.date!));
  pastCache.set(entries,{names,months});
  return months;
}

function calendar(garage:Garage|undefined,dues:ServiceDue[]) {
  const months=new Map<string,JournalRow[]>();
  if (!garage) return months;
  for (const due of dues) {
    if (!due.dueDate) continue;
    const key=due.dueDate.slice(0,7);
    if (!months.has(key)) months.set(key,[]);
    months.get(key)!.push(planned(due));
  }
  const history=pastMonths(garage);
  for (const [key,plans] of months) {
    const rows=plans.concat(history.get(key)??[]);
    months.set(key,rows.sort((a,b)=>a.date!.localeCompare(b.date!)));
  }
  for (const [key,entries] of history) if (!months.has(key)) months.set(key,entries);
  return months;
}

export function overview(garage:Garage | undefined,today:string) {
  const dues=garage ? serviceDues(garage,today) : [];
  const attention=dues.filter(d=>d.status==='due'||d.status==='soon').map(planned);
  attention.sort((a,b)=>Number(b.status==='due')-Number(a.status==='due') ||
    (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31') || a.title.localeCompare(b.title,'hu'));
  // Csak a naptár olvassa a hónapokat. Az Otthon és a Teendők nem
  // formáznak több évnyi előzményt pusztán az óraállás változása miatt.
  let months:Map<string,JournalRow[]>|undefined;
  return {attention,get months(){return months??=calendar(garage,dues);}};
}
