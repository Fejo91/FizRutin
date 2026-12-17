import type { Garage, ServiceDue } from '../garage/model';
import type { Ledger } from './ledger';
import {
  checkText, isLow, isNeeded, isOpen, isOrdered, normalizedName, requireStock,
  type Procurement, type StockState,
} from './stock';
import { serviceDues } from '../garage/model';

export const groupIcons = {
  'package-variant-closed':'Készlet', 'tooth-outline':'Ápolás', 'car-outline':'Jármű',
  dumbbell:'Edzés', 'home-outline':'Otthon', 'flower-outline':'Kert', paw:'Kisállat',
} as const;
export const groupColors = {
  mint:'Türkiz', blue:'Kék', green:'Zöld', warn:'Arany', red:'Korall',
} as const;
export type Member = {itemId:string; planId?:string};
export type EquipmentGroup = {
  id:string; name:string; icon:keyof typeof groupIcons; color:keyof typeof groupColors;
  favorite:boolean; note?:string; topicId?:string; members:Member[];
};

export function validateGroups(input:unknown, stock:StockState, garage?:Garage):EquipmentGroup[] {
  requireStock(Array.isArray(input), 'Az eszközcsoportok listája hiányzik.');
  const items = new Map(stock.items.map(i=>[i.id,i]));
  const topics = new Set(garage?.vehicles.map(t=>t.id));
  const plans = new Map(garage?.plans.map(p=>[p.id,p]));
  const ids = new Set<string>(), names = new Set<string>();
  for (const group of input as EquipmentGroup[]) {
    checkText(group?.id,240,'csoportazonosító');
    checkText(group.name,100,'csoportnév');
    const name=normalizedName(group.name);
    requireStock(!ids.has(group.id) && !names.has(name), 'Már van ilyen nevű vagy azonosítójú eszközcsoport.');
    ids.add(group.id); names.add(name);
    requireStock(Array.isArray(group.members) && typeof group.favorite==='boolean' &&
      typeof group.icon==='string' && Object.prototype.hasOwnProperty.call(groupIcons,group.icon) &&
      typeof group.color==='string' && Object.prototype.hasOwnProperty.call(groupColors,group.color) &&
      (group.note===undefined || (typeof group.note==='string' && group.note.length<=2000)),
      'Hibás csoportadat vagy túl hosszú megjegyzés.');
    requireStock(group.topicId===undefined || topics.has(group.topicId), 'Az eszközcsoport naplótémája hiányzik.');
    const seen=new Set<string>();
    for (const member of group.members) {
      const item=items.get(member?.itemId);
      requireStock(item && !seen.has(item.id),'Hiányzó vagy ismételt tétel az eszközcsoportban.');
      seen.add(item.id);
      if (member.planId!==undefined) {
        const plan=plans.get(member.planId);
        requireStock(plan && plan.vehicleId===group.topicId && item.kind==='consumable',
          'A csere terve nem tartozik a választott témához vagy fogyóeszközhöz.');
      }
    }
  }
  return input;
}

export function saveGroup(data:Ledger, group:EquipmentGroup, original?:EquipmentGroup):Ledger {
  const groups=data.home.groups ?? [];
  requireStock(groups.find(g=>g.id===group.id)===original && (!original || original.id===group.id),
    'A csoport közben módosult. Nyisd meg újra.');
  const saved={...group,name:group.name.trim(),note:group.note?.trim()||undefined};
  const next=original ? groups.map(g=>g===original ? saved : g) : [saved,...groups];
  validateGroups(next,data.home.stock,data.home.garage);
  return {...data,home:{...data.home,groups:next}};
}

export function removeGroup(data:Ledger, group:EquipmentGroup):Ledger {
  const existing=data.home.groups;
  requireStock(existing && existing.includes(group), 'A csoport közben megváltozott.');
  const groups=existing.filter(g=>g!==group);
  return {...data,home:{...data.home,groups:groups.length ? groups : undefined}};
}

export function groupIndex(stock:StockState, garage:Garage|undefined, today:string) {
  const items = new Map(stock.items.map(i=>[i.id,i]));
  const topics = new Map(garage?.vehicles.map(t=>[t.id,t]));
  const plans = new Map(garage?.plans.map(p=>[p.id,p]));
  const due = new Map(garage ? serviceDues(garage,today).map(d=>[d.plan.id,d]) : []);
  const requests = new Map<string,Procurement[]>();
  for (const r of stock.requests) {
    if (!r.itemId || !isOpen(r)) continue;
    const bucket=requests.get(r.itemId) ?? [];
    bucket.push(r);
    requests.set(r.itemId,bucket);
  }
  return {items,topics,plans,due,requests,today};
}

export function groupSummary(group:EquipmentGroup,index:ReturnType<typeof groupIndex>) {
  const members=group.members.map(member=>{
    const item=index.items.get(member.itemId)!;
    const pending=index.requests.get(member.itemId) ?? [];
    const need=pending.filter(r=>isNeeded(r,index.today));
    const ordered=pending.filter(isOrdered);
    const plan=member.planId ? index.plans.get(member.planId) : undefined;
    return {item,member,plan,pending,need,ordered};
  });
  const due=new Map<string,ServiceDue>();
  for (const {plan} of members) {
    const next=plan && index.due.get(plan.id);
    if (next) due.set(next.plan.id,next);
  }
  const urgency = {due:0,soon:1,ok:2,unknown:3};
  const deadlines=[...due.values()].sort((a,b)=>urgency[a.status]-urgency[b.status] ||
    (a.dueDate??'~').localeCompare(b.dueDate??'~') || (a.kmLeft??Infinity)-(b.kmLeft??Infinity));
  return {members,deadlines,topic:group.topicId ? index.topics.get(group.topicId) : undefined,
    needed:members.filter(m=>m.need.length).length, ordered:members.filter(m=>m.ordered.length).length,
    low:members.filter(m=>m.item.quantity>0 && isLow(m.item)).length,
    deferred:members.filter(m=>m.pending.length && !m.need.length && !m.ordered.length).length,
    empty:members.filter(m=>!m.item.archived && m.item.kind==='consumable' && !m.item.quantity).length};
}
