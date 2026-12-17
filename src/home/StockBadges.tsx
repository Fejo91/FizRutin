import React from 'react';
import { Badge, colors } from './StockControls';
import { effectiveStatus, isLow, stockStatus, type InventoryItem, type Procurement } from './stock';

type Style = Required<React.ComponentProps<typeof Badge>>;
export function itemBadge(item:InventoryItem):Style {
  if (item.archived) return {icon:'archive-outline',label:'Archiválva',color:colors.muted};
  if (item.kind==='durable') return {icon:'cube-outline',label:item.condition || 'Tartós tárgy',color:colors.blue};
  if (!item.quantity) return {icon:'package-variant',label:'Elfogyott',color:colors.red};
  if (isLow(item)) return {icon:'alert-circle-outline',label:stockStatus(item),color:colors.warn};
  return {icon:'check-circle-outline',label:item.monitor?'Készleten':'Készleten · figyelés nélkül',color:colors.mint};
}

const requests:Record<Procurement['status'],Style>={
  'Javasolt': {icon:'cart-plus',label:'Beszerzendő',color:colors.warn},
  'Bevásárlólistán': {icon:'cart-outline',label:'Bevásárlólistán',color:colors.blue},
  'Megrendelve': {icon:'truck-outline',label:'Megrendelve',color:colors.blue},
  'Részben átvéve': {icon:'package-variant-closed',label:'Részben átvéve',color:colors.warn},
  'Átvéve': {icon:'check-circle-outline',label:'Átvéve',color:colors.mint},
  'Elhalasztva': {icon:'clock-outline',label:'Elhalasztva',color:colors.muted},
  'Törölve': {icon:'close-circle-outline',label:'Törölve',color:colors.muted},
};

export function requestBadge(request:Procurement,today:string) {
  return requests[effectiveStatus(request,today)];
}
