import type { Ledger } from './ledger';
import { changeStock } from './ledger';
import { dayKey, id } from './types';
import { saveEntry, serviceDues, type ServiceEntry } from '../garage/model';
import { changeJournal } from '../garage/accounting';
import { moveStock, requireStock, undoMovement, type InventoryItem, type StockData } from './stock';

export type GroupAction = {
  groupId:string; itemId:string; amount:number; km?:number;
};
export type GroupUndo = {before:Ledger; after:Ledger; movementId:string};
export type ApplyGroup = (before:Ledger, next:Ledger)=>boolean;

// Ugyanannak a kirajzolt gombnak a második eseménye már nem írhat az
// első művelet eredményére, akkor sem, ha a React még nem rajzolt újra.
export function commitGroup(current:Ledger, before:Ledger, next:Ledger, replace:(value:Ledger)=>void) {
  requireStock(current===before,'A készlet vagy a napló közben megváltozott. Ellenőrizd újra.');
  replace(next);
  return true;
}

// Kizárólag memóriában tartott, egyetlen visszavonási pont. Az állapotok
// ugyanazokat a változatlan listákat osztják meg, nem másoljuk a naplót.
export function openReserve(before:Ledger, {groupId,itemId,amount,km}:GroupAction):GroupUndo {
  const {home}=before;
  const group=home.groups?.find(g=>g.id===groupId);
  const member=group?.members.find(m=>m.itemId===itemId);
  const item=home.stock.items.find(i=>i.id===itemId);
  requireStock(group && member && item && item.kind==='consumable' && !item.archived,
    'Válassz aktív fogyóeszközt a csoportból.');
  const today=dayKey();
  const action=member.planId ? 'Csere' : 'Bontás';
  const afterStock=changeStock(before,data=>moveStock(data,itemId,'Felhasználás',amount,action+' · '+group.name));
  let after=afterStock;
  if (group.topicId) {
    const garage=home.garage;
    const topic=garage?.vehicles.find(v=>v.id===group.topicId);
    requireStock(garage && topic && !topic.archived,'A naplótéma archivált. Állítsd vissza, vagy módosítsd a kapcsolatot.');
    const plan=member.planId ? serviceDues(garage,today).find(d=>d.plan.id===member.planId)?.plan : undefined;
    requireStock(!member.planId || plan?.vehicleId===topic.id,'A terv már lezárt vagy archivált. Módosítsd a kapcsolatot.');
    const entry:ServiceEntry={
      id:id(), vehicleId:topic.id, planId:plan?.id, date:today, km,
      title:plan?.title ?? item.title, note:group.name+' · '+action+' · '+item.title+' · '+amount+' '+item.unit,
    };
    after=changeJournal(afterStock,g=>saveEntry(g,entry,today));
  }
  return {before,after,movementId:after.home.stock.movements[0].id};
}

export function undoReserve(current:Ledger, action:GroupUndo):Ledger {
  const {before,after,movementId}=action;
  requireStock(current===after,'Közben más adat módosult. A későbbi változtatásokat nem írjuk felül.');
  const stock=after.home.stock;
  const reversed=undoMovement({stock,shopping:after.shopping},movementId);
  // A valódi mozgás és a visszavonás megmarad. A korábbi nyitott igény,
  // egyedi listaár, ciklus, napló és óraállás pontosan a csere előtti lesz.
  return {...before,home:{...before.home,stock:{...before.home.stock,movements:reversed.stock.movements}}};
}

export function stockStep(data:StockData, item:InventoryItem, step:'use'|'unit'|'pack') {
  const latest=data.stock.items.find(i=>i.id===item.id);
  requireStock(latest && (step!=='pack' || (latest.packSize && latest.packSize===item.packSize)),
    'A kiszerelés megváltozott, ellenőrizd a terméket.');
  return moveStock(data,item.id,step==='use'?'Felhasználás':'Bevételezés',
    step==='pack' ? latest.packSize! : 1,step==='pack'?'1 csomag':undefined);
}
