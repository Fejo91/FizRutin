import {plain} from '../home/types';
import {entryFacts,serviceDues,type Garage,type ServiceDue,type ServiceEntry,type ServicePlan,type Vehicle} from './model';

export type Row =
  | {kind:'topic'; vehicle:Vehicle}
  | {kind:'plan'; vehicle:Vehicle; plan:ServicePlan; due?:ServiceDue}
  | {kind:'entry'; entry:ServiceEntry};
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
  const {entryCounts,historyCounts}=entryFacts(entries);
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
  // Az aktuális kilométerérték nem része a bejegyzés keresőszövegének.
  // A sorhoz tartozó járművet csak kirajzoláskor, az aktuális térképből
  // vesszük. Így egy leolvasás nem épít újra akár 50 000 listaelemet.
  let text=new WeakMap<ServiceEntry,string>();
  let labels:string|undefined;
  let last:{key:string; rows:Row[]}|undefined;
  function search(selection:Selection,needle:string,vehicles:Map<string,Vehicle>,plans:Map<string,ServicePlan>):Row[] {
    const currentLabels=needle ? JSON.stringify([
      Array.from(vehicles.values(),v=>[v.id,v.name,v.plate]),
      Array.from(plans.values(),p=>[p.id,p.title]),
    ]) : undefined;
    if (currentLabels!==undefined && currentLabels!==labels) {
      labels=currentLabels;
      text=new WeakMap();
      last=undefined;
    }
    const {topic,planId,filter,pin}=selection;
    const key=JSON.stringify([topic,planId,filter,pin,needle]);
    if (last?.key===key) return last.rows;
    const rows:Row[]=[];
    for (const entry of select(topic,planId)) {
      if ((topic && topic!==entry.vehicleId) || (filter==='booked' && !entry.booked)) continue;
      if (needle) {
        let value=text.get(entry);
        if (value===undefined) {
          const v=vehicles.get(entry.vehicleId)!;
          value=plain([entry.title,entry.note,entry.date,fmtKm(entry.km),entry.workshop,v.name,v.plate,
            entry.planId?plans.get(entry.planId)?.title:undefined].join(' '));
          text.set(entry,value);
        }
        if (!value.includes(needle)) continue;
      }
      const row:Row={kind:'entry',entry};
      if (pin===entry.id) rows.unshift(row);
      else rows.push(row);
    }
    last={key,rows};
    return rows;
  }
  return {entryCounts,historyCounts,search,entries};
}

export function journalIndex(g:Garage,today:string,history=historyIndex(g.entries)) {
  if (history.entries!==g.entries) history=historyIndex(g.entries);
  const vehicles=new Map(g.vehicles.map(v=>[v.id,v]));
  const plans=new Map(g.plans.map(p=>[p.id,p]));
  const dues=new Map(serviceDues(g,today).map(d=>[d.plan.id,d]));
  const planCounts=new Map<string,number>();
  const active=g.vehicles.filter(v=>!v.archived);
  const topics=g.vehicles.map(v=>({id:v.id,title:[v.name,v.plate,v.archived?'Archivált':''].filter(Boolean).join(' · ')}));
  type Current=Exclude<Row,{kind:'entry'}>;
  const live:Current[]=[],completed:Current[]=[],archived:Current[]=[];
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
  function matches(needle:string,row:Current) {
    if (!needle) return true;
    const {vehicle:v}=row;
    const key=row.kind==='plan'?row.plan:v;
    let value=cache.get(key);
    if (value===undefined) {
      if (row.kind==='topic') value=plain([v.name,v.plate,v.note].join(' '));
      else value=plain([row.plan.title,row.plan.note,v.name,v.plate,row.due?.dueDate,fmtKm(row.due?.dueKm)].join(' '));
      cache.set(key,value);
    }
    return value.includes(needle);
  }
  function search(selection:Selection):Row[] {
    const {query,tab,filter,topic,pin}=selection;
    const needle=plain(query).replace(/(\d)\s+(?=\d)/g,'$1');
    const shown:Row[]=[];
    if (tab==='topic') {
      for (const vehicle of g.vehicles) {
        if (vehicle.archived!==(filter==='archive')) continue;
        const row:Row={kind:'topic',vehicle};
        if (matches(needle,row)) shown.push(row);
      }
    } else if (tab==='entry') {
      return history.search(selection,needle,vehicles,plans);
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

export function journalFocus(g:Garage,index:ReturnType<typeof journalIndex>,focusId?:string) {
  const plan=focusId ? index.plans.get(focusId) : undefined;
  const entry=focusId && !plan ? g.entries.find(e=>e.id===focusId) : undefined;
  const subject=focusId && !plan && !entry ? index.vehicles.get(focusId) : undefined;
  const archived=subject?.archived || plan && (plan.archived || index.vehicles.get(plan.vehicleId)?.archived);
  return {
    tab:(subject?'topic':entry?'entry':plan || index.dues.size?'plan':g.entries.length?'entry':'topic') as Tab,
    vehicleId:subject?.id ?? entry?.vehicleId ?? plan?.vehicleId,
    filter:(archived?'archive':plan && !index.dues.has(plan.id)?'completed':'all') as Filter,
  };
}
