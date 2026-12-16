import { kmText, serviceDues, type Garage, type ServiceDue, type ServiceEntry } from './model';

export type JournalRow = {id:string;title:string;date?:string;detail:string;past:boolean;status?:ServiceDue['status']};

function lastDetails(row:ServiceEntry) {
  return [row.date, row.km===undefined ? undefined : kmText(row.km)].filter(Boolean).join(' · ');
}

export function overview(garage:Garage | undefined,today:string) {
  const attention: JournalRow[] = [];
  const months = new Map<string,JournalRow[]>();
  if (!garage) return {months,attention};
  const topics = new Map(garage.vehicles.map(v=>[v.id,v]));
  function add(row:JournalRow) {
    if (!row.date) return;
    const month=row.date.slice(0,7);
    if (!months.has(month)) months.set(month,[]);
    months.get(month)!.push(row);
  }
  for (const {plan,vehicle,last,dueDate,dueKm,kmLeft,status} of serviceDues(garage,today)) {
    const target = dueKm===undefined ? '' : kmText(dueKm) + (kmLeft===undefined ? '' :
      kmLeft===0 ? ' · elérve' : ' · '+kmText(Math.abs(kmLeft))+(kmLeft<0 ? ' túllépés' : ' hátra'));
    const detail = [[dueDate,target].filter(Boolean).join(' vagy '),
      last && 'Legutóbb: '+lastDetails(last)].filter(Boolean).join('\n');
    const row = {id:plan.id, title:vehicle.name+' · '+plan.title,date:dueDate,detail,status,past:false};
    if (status==='due'||status==='soon') attention.push(row);
    add(row);
  }
  for (const entry of garage.entries) {
    // A könyvelt bejegyzés a normál költéskártyáról nyílik meg.
    if (!entry.date || entry.booked) continue;
    const topic = topics.get(entry.vehicleId);
    if (!topic) continue;
    add({id:entry.id, date:entry.date,title:topic.name+' · '+entry.title,detail:lastDetails(entry),past:true});
  }
  attention.sort((a,b)=>Number(b.status==='due')-Number(a.status==='due') ||
    (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31') || a.title.localeCompare(b.title,'hu'));
  for (const list of months.values()) list.sort((a,b)=>a.date!.localeCompare(b.date!));
  return {months,attention};
}
