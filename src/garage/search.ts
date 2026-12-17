import {plain} from '../home/types';
import {serviceDues,type Garage,type ServiceDue,type ServiceEntry,type ServicePlan,type Vehicle} from './model';

export type Row =
  | {kind:'topic'; vehicle:Vehicle}
  | {kind:'plan'; vehicle:Vehicle; plan:ServicePlan; due?:ServiceDue}
  | {kind:'entry'; vehicle:Vehicle; entry:ServiceEntry};
export type Tab=Row['kind'];
export type Filter='all'|'attention'|'archive'|'completed'|'booked';
export type Selection={tab:Tab;topic:string;planId:string;query:string;filter:Filter;pin?:string};
export type ViewState=Selection & {expanded?:string;compact:boolean;filterOpen:boolean;offset:number};

export const rowId=(row:Row)=>row.kind==='topic'?row.vehicle.id:row.kind==='entry'?row.entry.id:row.plan.id;
const priority={due:0,soon:1,unknown:2,ok:3};
const fmtKm=(km?:number)=>km===undefined ? undefined : String(km);

function comparePlans(a:Row,b:Row) {
  if (a.kind!=='plan' || b.kind!=='plan' || !a.due || !b.due) return 0;
  return priority[a.due.status]-priority[b.due.status] ||
    (a.due.dueDate??'~').localeCompare(b.due.dueDate??'~') ||
    (a.due.kmLeft??Infinity)-(b.due.kmLeft??Infinity);
}

function compareEntries(a:ServiceEntry,b:ServiceEntry) {
  return a.date===b.date ? (b.km??-1)-(a.km??-1) : a.date>b.date ? -1 : 1;
}

// Csak az első keresésnél épül fel a normalizált szöveg és csak a vizsgált
// sorokhoz. A futásteljesítmény változása nem érinti az előzmények sorrendjét.
export function historyIndex(entries:ServiceEntry[]) {
  const entryCounts=new Map<string,number>(), historyCounts=new Map<string,number>();
  for (const e of entries) {
    entryCounts.set(e.vehicleId,(entryCounts.get(e.vehicleId)??0)+1);
    if (e.planId) historyCounts.set(e.planId,(historyCounts.get(e.planId)??0)+1);
  }
  let sorted:ServiceEntry[]|undefined;
  const byTopic=new Map<string,ServiceEntry[]>(), byPlan=new Map<string,ServiceEntry[]>();
  function add(map:Map<string,ServiceEntry[]>,key:string,row:ServiceEntry) {
    const group=map.get(key);
    if (group) group.push(row);
    else map.set(key,[row]);
  }
  function select(topic:string,planId:string) {
    if (!sorted) {
      sorted=entries.slice().sort(compareEntries);
      for (const e of sorted) {
        add(byTopic,e.vehicleId,e);
        if (e.planId) add(byPlan,e.planId,e);
      }
    }
    return planId ? byPlan.get(planId)??[] : topic ? byTopic.get(topic)??[] : sorted;
  }
  return {entryCounts,historyCounts,select};
}

export function journalIndex(g:Garage,today:string,history=historyIndex(g.entries)) {
  const vehicles=new Map(g.vehicles.map(v=>[v.id,v]));
  const plans=new Map(g.plans.map(p=>[p.id,p]));
  const dues=new Map(serviceDues(g,today).map(d=>[d.plan.id,d]));
  const planCounts=new Map<string,number>();
  const active=g.vehicles.filter(v=>!v.archived);
  const topics=g.vehicles.map(v=>({id:v.id,title:[v.name,v.plate,v.archived?'Archivált':''].filter(Boolean).join(' · ')}));
  const live:Row[]=[],completed:Row[]=[],archived:Row[]=[];
  for (const plan of g.plans) {
    const vehicle=vehicles.get(plan.vehicleId)!;
    const due=dues.get(plan.id);
    const row:Row={kind:'plan',plan,vehicle,due};
    if (due) {
      planCounts.set(plan.vehicleId,(planCounts.get(plan.vehicleId)??0)+1);
      live.push(row);
    } else if (plan.archived || vehicle.archived) archived.push(row);
    else completed.push(row);
  }
  live.sort(comparePlans);
  const cache=new WeakMap<object,string>();
  function matches(needle:string,row:Row) {
    if (!needle) return true;
    const {vehicle:v}=row;
    const key=row.kind==='entry'?row.entry:row.kind==='plan'?row.plan:v;
    let value=cache.get(key);
    if (value===undefined) {
      if (row.kind==='topic') value=plain([v.name,v.plate,v.note].join(' '));
      else if (row.kind==='plan') value=plain([row.plan.title,row.plan.note,v.name,v.plate,row.due?.dueDate,fmtKm(row.due?.dueKm)].join(' '));
      else {
        const e=row.entry;
        value=plain([e.title,e.note,e.date,fmtKm(e.km),e.workshop,v.name,v.plate,e.planId?plans.get(e.planId)?.title:undefined].join(' '));
      }
      cache.set(key,value);
    }
    return value.includes(needle);
  }
  function search({query,tab,filter,topic,planId,pin}:Selection):Row[] {
    const needle=plain(query).replace(/(\d)\s+(?=\d)/g,'$1');
    const shown:Row[]=[];
    if (tab==='topic') {
      for (const vehicle of g.vehicles) {
        if (vehicle.archived!==(filter==='archive')) continue;
        const row:Row={kind:'topic',vehicle};
        if (matches(needle,row)) shown.push(row);
      }
    } else if (tab==='entry') {
      for (const entry of history.select(topic,planId)) {
        if ((topic && topic!==entry.vehicleId) || (filter==='booked' && !entry.booked)) continue;
        const row:Row={kind:'entry',vehicle:vehicles.get(entry.vehicleId)!,entry};
        if (matches(needle,row)) shown.push(row);
      }
    } else {
      const group=filter==='archive'?archived:filter==='completed'?completed:live;
      for (const row of group) {
        if (topic && topic!==row.vehicle.id) continue;
        if (filter==='attention' && row.kind==='plan' && row.due?.status!=='soon' && row.due?.status!=='due') continue;
        if (matches(needle,row)) shown.push(row);
      }
    }
    if (pin) {
      const i=shown.findIndex(row=>rowId(row)===pin);
      if (i>0) shown.unshift(...shown.splice(i,1));
    }
    return shown;
  }
  return {vehicles,plans,dues,planCounts,entryCounts:history.entryCounts,historyCounts:history.historyCounts,active,topics,search};
}
