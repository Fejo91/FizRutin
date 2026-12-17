import { assertPurchaseDay, parseQuantity, resizeShopping, syncShoppingDetails, type StockData } from './stock';
import type { ShoppingCategory, ShoppingItem } from './types';

type Edit = {title:string; category:ShoppingCategory; amount?:number; quantity:string; note:string; date:string};

// A sorhoz nem kapcsolt vásárlás dátuma is mozgathat egy vele közös
// gyűjtőben lévő leltári vásárlást. A név, kategória és jegyzet viszont soha.
export function editShopping(data:StockData, original:ShoppingItem, fields:Edit) {
  if (data.shopping.find(row=>row.id===original.id)!==original) {
    throw new Error('A tétel közben megváltozott. Nyisd meg újra szerkesztésre.');
  }
  const dateChanged=original.completed && fields.date!==original.purchasedOn;
  if (dateChanged) assertPurchaseDay(fields.date);
  if (original.procurementId && !original.completed) {
    const quantity=parseQuantity(fields.quantity,original.stockUnit!);
    if (quantity!==original.stockQuantity) data=resizeShopping(data,original.id,quantity);
  }
  const affected=new Set<string>();
  const shopping=data.shopping.map(row=>{
    const current=row.id===original.id;
    if (!current && !(dateChanged && row.completed && original.purchaseGroupId &&
      row.purchaseGroupId===original.purchaseGroupId)) return row;
    if (row.procurementId && row.completed && (dateChanged || (current && row.amount!==fields.amount))) {
      affected.add(row.procurementId);
    }
    if (!current) return {...row,purchasedOn:fields.date};
    return {...row,title:fields.title,category:fields.category,amount:fields.amount,
      note:fields.note.trim().slice(0,240)||undefined,
      quantity:row.procurementId ? row.quantity : fields.quantity.trim().slice(0,60)||undefined,
      purchasedOn:row.completed ? fields.date : undefined};
  });
  const next={...data,shopping};
  return affected.size && data.stock.requests.some(r=>r.itemId && affected.has(r.id))
    ? syncShoppingDetails(next) : next;
}
