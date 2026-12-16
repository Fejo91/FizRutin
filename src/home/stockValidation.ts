import { ShoppingItem, validDay } from './types';
import {
  InventoryItem, StockMovement, StockState, Procurement, StorageLocation,
  movementKinds, requestStatuses, stockCategories, checkItem, checkPrice, checkQuantity, checkText,
  automaticQuantity, isLow, isOpen, normalizedName, remaining, requireStock, roundStock,
} from './stockModel';

function timestamp(value: unknown) {
  return typeof value === 'string' && validDay(value.slice(0, 10)) &&
    value[10] === 'T' && Number.isFinite(Date.parse(value));
}

function indexById<T extends { id: string }>(array: T[], label: string) {
  const values = new Map<string, T>();
  for (const value of array) {
    checkText(value?.id, 240, label + ' azonosító');
    requireStock(!values.has(value.id), 'Ismétlődő azonosító a következő adatokban: ' + label + '.');
    values.set(value.id, value);
  }
  return values;
}

function checkLocations(locations: Map<string, StorageLocation>) {
  const known = new Set<string>();
  const names = new Set<string>();
  for (const node of locations.values()) {
    checkText(node.name, 100, 'helynév');
    const key = JSON.stringify([node.parentId, normalizedName(node.name)]);
    requireStock(!names.has(key), 'Ismétlődő helynév ugyanazon szülő alatt.');
    names.add(key);
    const visited = new Set<string>();
    let cursor: StorageLocation | undefined = node;
    while (cursor && !known.has(cursor.id)) {
      requireStock(!visited.has(cursor.id), 'Körkörös tárolási hierarchia.');
      visited.add(cursor.id);
      if (cursor.parentId === undefined) break;
      cursor = locations.get(cursor.parentId);
      requireStock(cursor, 'Hiányzó szülő a helyek között.');
    }
    for (const locationId of visited) known.add(locationId);
  }
}

function checkRequests(requests: Map<string, Procurement>, items: Map<string, InventoryItem>) {
  const pending = new Map<string, Procurement>();
  const overrides = new Set<string>();
  const ordered = new Map<string, number>();
  for (const req of requests.values()) {
    checkText(req.title, 160, 'beszerzés neve');
    checkQuantity(req.quantity, req.unit, true);
    checkQuantity(req.received, req.unit);
    checkPrice(req.unitPrice);
    if (req.removedQuantity !== undefined) checkQuantity(req.removedQuantity, req.unit);
    if (req.overrideCycle !== undefined) checkText(req.overrideCycle, 240, 'kézi igény ciklusa');
    requireStock(timestamp(req.createdAt) && timestamp(req.updatedAt)
      && requestStatuses.includes(req.status) && req.received <= req.quantity
      && typeof req.automatic === 'boolean' && typeof req.listed === 'boolean' && typeof req.ordered === 'boolean'
      && !(req.listed && req.ordered) && (!req.automatic || req.itemId)
      && (!req.overrideCycle || (req.itemId && !req.automatic)),
    'Érvénytelen beszerzési igény.');
    requireStock(req.status === 'Elhalasztva' ? validDay(req.deferredUntil) && !req.listed && !req.ordered :
      req.deferredUntil === undefined, 'Érvénytelen halasztás.');
    const status = req.received === req.quantity ? 'Átvéve' : req.status === 'Törölve' || req.status === 'Elhalasztva'
      ? req.status : req.received > 0 ? 'Részben átvéve' : req.ordered ? 'Megrendelve'
      : req.listed ? 'Bevásárlólistán' : 'Javasolt';
    requireStock(req.status === status && (isOpen(req) || !req.listed), 'Érvénytelen beszerzési állapot.');
    if (req.itemId === undefined) continue;
    const item = items.get(req.itemId);
    requireStock(item && item.unit === req.unit && !(item.archived && isOpen(req)), 'Hibás beszerzési kapcsolat.');
    if (!isOpen(req)) continue;
    if (req.ordered) {
      ordered.set(item.id, roundStock((ordered.get(item.id) ?? 0) + remaining(req)));
    } else if (req.automatic) {
      requireStock(!pending.has(item.id) && item.kind === 'consumable', 'Hibás vagy ismétlődő automatikus igény.');
      pending.set(item.id, req);
    } else if (req.overrideCycle) overrides.add(item.id);
  }
  for (const item of items.values()) {
    const req = pending.get(item.id);
    const suggested = automaticQuantity(item, ordered.get(item.id) ?? 0, req?.received ?? 0, overrides.has(item.id));
    requireStock(suggested === (req ? remaining(req) : 0), 'Hiányzó vagy eltérő automatikus igény.');
  }
}

function checkMovements(movements: StockMovement[], items: Map<string, InventoryItem>, requests: Map<string, Procurement>) {
  const quantities = new Map<string, number>();
  const previous = new Map<string, StockMovement>();
  const purchases = new Map<string, StockMovement>();
  const undone = new Set<string>();
  const totals = new Map<string, number>();
  for (let i = movements.length - 1; i >= 0; i--) {
    const m = movements[i];
    const item = items.get(m.itemId);
    requireStock(item && item.unit === m.unit && movementKinds.includes(m.kind) && timestamp(m.at),
      'Érvénytelen készletmozgás.');
    requireStock(m.note === undefined || (typeof m.note === 'string' && m.note.length <= 2000), 'Hibás mozgási megjegyzés.');
    checkQuantity(m.quantity, m.unit);
    requireStock((m.kind === 'Nyitókészlet') === !quantities.has(m.itemId)
      && (quantities.get(m.itemId) ?? 0) === m.previous && roundStock(m.quantity - m.previous) === m.change,
    'A készletmozgások sorrendje vagy mennyisége hibás.');
    if (m.kind === 'Felhasználás' || m.kind === 'Selejtezés') requireStock(m.change < 0, 'Érvénytelen fogyás.');
    if (m.kind === 'Bevételezés' || m.kind === 'Beszerzés') requireStock(m.change > 0, 'Érvénytelen bevételezés.');
    if (m.kind === 'Áthelyezés') requireStock(m.change === 0, 'Az áthelyezés nem módosíthatja a készletet.');
    if (m.kind === 'Beszerzés') {
      checkText(m.shoppingId, 240, 'vásárlás azonosítója');
      checkText(m.requestId, 240, 'beszerzés azonosítója');
      requireStock(!purchases.has(m.shoppingId) && requests.get(m.requestId)?.itemId === m.itemId && validDay(m.purchaseDate),
        'Hibás vagy ismétlődő beszerzési mozgás.');
      checkPrice(m.unitPrice);
      purchases.set(m.shoppingId, m);
      totals.set(m.requestId, roundStock((totals.get(m.requestId) ?? 0) + m.change));
    } else {
      requireStock(m.shoppingId === undefined && m.requestId === undefined && m.purchaseDate === undefined && m.unitPrice === undefined,
        'Téves beszerzési kapcsolat egy készletmozgásnál.');
    }
    if (m.kind === 'Visszavonás') {
      const original = m.undoOf && previous.get(m.undoOf);
      requireStock(original && !undone.has(original.id) && original.itemId === m.itemId &&
        !['Nyitókészlet', 'Áthelyezés', 'Visszavonás'].includes(original.kind) && -original.change === m.change,
      'Érvénytelen vagy ismétlődő visszavonás.');
      undone.add(original.id);
      if (original.shoppingId && original.requestId) {
        purchases.delete(original.shoppingId);
        totals.set(original.requestId, roundStock((totals.get(original.requestId) ?? 0) - original.change));
      }
    } else requireStock(m.undoOf === undefined, 'Téves visszavonási kapcsolat.');
    previous.set(m.id, m);
    quantities.set(item.id, m.quantity);
  }
  for (const item of items.values()) {
    requireStock(quantities.get(item.id) === item.quantity, 'A leltár és a mozgásnapló készlete eltér.');
  }
  for (const req of requests.values()) {
    if (req.itemId) requireStock((totals.get(req.id) ?? 0) === req.received,
      'A beszerzés és a mozgásnapló mennyisége eltér.');
  }
  return purchases;
}

function checkShopping(shopping: ShoppingItem[], requests: Map<string, Procurement>, purchases: Map<string, StockMovement>) {
  const listed = new Set<string>();
  const totals = new Map<string, number>();
  for (const row of shopping) {
    if (row.procurementId === undefined) {
      requireStock(row.stockUnit === undefined && row.stockQuantity === undefined && !purchases.has(row.id),
        'Hiányzó beszerzési azonosító.');
      continue;
    }
    const req = requests.get(row.procurementId);
    requireStock(req && row.stockQuantity !== undefined && req.unit === row.stockUnit, 'Érvénytelen kapcsolat a bevásárlólistán.');
    checkQuantity(row.stockQuantity, req.unit, true);
    if (!row.completed) {
      requireStock(!listed.has(req.id) && req.listed && remaining(req) === row.stockQuantity && !purchases.has(row.id),
        'Ismétlődő vagy eltérő mennyiségű bevásárlólista-igény.');
      listed.add(req.id);
      continue;
    }
    requireStock(validDay(row.purchasedOn) && row.purchaseGroupId, 'A vásárlási előzmény hiányos.');
    if (req.itemId) {
      const purchase = purchases.get(row.id);
      requireStock(purchase && purchase.requestId === req.id && purchase.change === row.stockQuantity &&
        purchase.purchaseDate === row.purchasedOn && purchase.unitPrice ===
          (row.amount === undefined ? undefined : roundStock(row.amount / row.stockQuantity)),
      'A bevásárlás és a készletmozgás eltér.');
    }
    totals.set(req.id, roundStock((totals.get(req.id) ?? 0) + row.stockQuantity));
  }
  for (const req of requests.values()) {
    requireStock(listed.has(req.id) === req.listed &&
      roundStock((totals.get(req.id) ?? 0) + (req.removedQuantity ?? 0)) === req.received,
    'Eltér a bevásárlólista és a beszerzési igény.');
  }
}

export function validateStock(value: unknown, shopping: ShoppingItem[]): StockState {
  const stock = value as StockState;
  requireStock(stock && Array.isArray(stock.items) && Array.isArray(stock.requests) &&
    Array.isArray(stock.locations) && Array.isArray(stock.categories) && Array.isArray(stock.movements),
  'Hiányos leltáradatok.');
  const items = indexById(stock.items, 'leltár');
  const locations = indexById(stock.locations, 'tárolási hely');
  const requests = indexById(stock.requests, 'beszerzés');
  indexById(stock.movements, 'mozgásnapló');
  indexById(shopping, 'bevásárlólista');
  checkLocations(locations);
  for (const name of stock.categories) checkText(name, 100, 'kategória');
  const allCategories = [...stockCategories, ...stock.categories];
  requireStock(new Set(allCategories.map(normalizedName)).size === allCategories.length, 'Ismétlődő leltári kategória.');
  const categories = new Set(allCategories);
  const locationIds = new Set(locations.keys());
  const cycles = new Set<string>();
  for (const item of stock.items) {
    checkItem(item, categories, locationIds);
    requireStock(timestamp(item.createdAt) && timestamp(item.updatedAt), 'Hibás időpont a leltárban.');
    if (item.cycle !== undefined) {
      checkText(item.cycle, 240, 'ciklusazonosító');
      requireStock(!cycles.has(item.cycle), 'Ismétlődő értesítési ciklus.');
      cycles.add(item.cycle);
    }
    requireStock(Boolean(item.cycle) === isLow(item) &&
      (item.dismissedCycle === undefined || item.cycle === item.dismissedCycle),
      'Hibás értesítési ciklus a leltárban.');
  }
  checkRequests(requests, items);
  const purchases = checkMovements(stock.movements, items, requests);
  checkShopping(shopping, requests, purchases);
  return stock;
}
