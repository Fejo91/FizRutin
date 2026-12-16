import { dayKey, id, ShoppingItem, validDay } from './types';
import {
  checkItem, checkPrice, checkQuantity, checkText, InventoryItem, isLow, isOpen, isOrdered,
  normalizedName, Procurement, remaining, requireStock, roundStock, stockCategories, StockData,
  StockMovement, StorageLocation, automaticQuantity, effectiveStatus, locationPath,
} from './stockModel';

export * from './stockModel';
export { validateStock } from './stockValidation';

function findItem(data: StockData, itemId: string) {
  const item = data.stock.items.find(it => it.id === itemId);
  requireStock(item, 'A leltári tétel nem található.');
  return item;
}

function findRequest(data: StockData, requestId: string) {
  const req = data.stock.requests.find(it => it.id === requestId);
  requireStock(req, 'A beszerzési igény nem található.');
  return req;
}

function replace<T extends { id: string }>(array: T[], next: T) {
  const index = array.findIndex(it => it.id === next.id);
  if (index < 0) return [next, ...array];
  const result = array.slice();
  result[index] = next;
  return result;
}

function updateItem(data: StockData, item: InventoryItem): StockData {
  return { ...data, stock: { ...data.stock, items: replace(data.stock.items, item) } };
}

function updateRequest(data: StockData, req: Procurement, previousShopping?: ShoppingItem): StockData {
  checkQuantity(req.quantity, req.unit, true);
  let shopping = data.shopping;
  const open = shopping.find(it => it.procurementId === req.id && !it.completed);
  if (req.listed && isOpen(req)) {
    const quantity = checkQuantity(remaining(req), req.unit, true);
    const previous = open ?? previousShopping;
    const listed: ShoppingItem = {
      id: previous?.id ?? id(), title: previous?.title ?? req.title,
      procurementId: req.id, stockQuantity: quantity, stockUnit: req.unit,
      quantity: String(quantity).replace('.', ',') + ' ' + req.unit,
      category: previous?.category ?? 'háztartás',
      // A listaelem ára a teljes mennyiségre vonatkozik. Változáskor új árat kell megadni.
      amount: previous?.stockQuantity === quantity ? previous.amount : undefined,
      note: previous?.note, completed: false, createdAt: previous?.createdAt ?? new Date().toISOString(),
    };
    shopping = replace(shopping, listed);
  } else if (open) {
    shopping = shopping.filter(it => it.id !== open.id);
  }
  return { stock: { ...data.stock, requests: replace(data.stock.requests, req) }, shopping };
}

// Csak az automatikus, még nem megrendelt javaslatot igazítjuk a tényleges készlethez.
// A kézi igény és a rendelés megmarad, ezek mennyiségét nem írjuk át egy fogyás miatt.
function replenish(data: StockData, itemId: string, updateListing = false): StockData {
  let item = findItem(data, itemId);
  const related = data.stock.requests.filter(req => req.itemId === itemId && isOpen(req));
  const pending = related.find(req => req.automatic && !req.ordered);
  if (Boolean(item.cycle) !== isLow(item)) {
    item = { ...item, cycle: isLow(item) ? id() : undefined, dismissedCycle: undefined };
    data = updateItem(data, item);
  }
  // A felülírt javaslatot a vásárlás visszavonása is újranyitja. A korábbi
  // ciklusból hozott, még nyitott kézi igény mellé sem kell második sor.
  const manualOverride = related.some(req => !req.ordered && req.overrideCycle);
  const orderedQty = related.reduce((sum, req) => sum + (isOrdered(req) ? remaining(req) : 0), 0);
  const suggested = automaticQuantity(item, orderedQty, pending?.received ?? 0, manualOverride);
  if (!suggested) {
    if (!pending) return data;
    return updateRequest(data, {
      ...pending, status: 'Törölve', listed: false, deferredUntil: undefined, updatedAt: new Date().toISOString(),
    });
  }
  const now = new Date().toISOString();
  const deferred = pending?.status === 'Elhalasztva';
  const listed = !deferred && (updateListing ? item.autoList : pending?.listed ?? item.autoList);
  return updateRequest(data, {
    id: pending?.id ?? id(), itemId, title: item.title,
    quantity: roundStock((pending?.received ?? 0) + suggested), unit: item.unit,
    received: pending?.received ?? 0, removedQuantity: pending?.removedQuantity,
    listed, ordered: false, automatic: true,
    status: deferred ? 'Elhalasztva' : pending?.received ? 'Részben átvéve' : listed ? 'Bevásárlólistán' : 'Javasolt',
    deferredUntil: pending?.deferredUntil, unitPrice: pending?.unitPrice ?? item.lastUnitPrice,
    createdAt: pending?.createdAt ?? now, updatedAt: now,
  });
}

function record(data: StockData, item: InventoryItem, previous: number, kind: StockMovement['kind'],
  detail: Pick<StockMovement, 'note' | 'undoOf' | 'shoppingId' | 'requestId' | 'purchaseDate' | 'unitPrice'> = {},
  batch?: StockMovement[],
): StockData {
  checkQuantity(item.quantity, item.unit);
  requireStock(!detail.note || detail.note.length <= 2000, 'A megjegyzés legfeljebb 2000 karakter lehet.');
  const at = new Date().toISOString();
  const movement: StockMovement = {
    ...detail, id: id(), itemId: item.id, kind, at, previous, unit: item.unit,
    quantity: item.quantity, change: roundStock(item.quantity - previous),
  };
  if (batch) batch.push(movement);
  return {
    ...data,
    stock: {
      ...data.stock, items: replace(data.stock.items, { ...item, updatedAt: at }),
      movements: batch ? data.stock.movements : [movement, ...data.stock.movements],
    },
  };
}

export function saveItem(data: StockData, input: Partial<InventoryItem> & { title: string }, newId?: string): StockData {
  const previous = input.id ? findItem(data, input.id) : undefined;
  const now = new Date().toISOString();
  const item: InventoryItem = {
    kind: 'consumable', unit: 'db', quantity: 0, category: 'Egyéb',
    minimum: 0, target: 1, monitor: true, autoList: false, notify: true,
    ...previous, ...input, title: input.title.trim(),
    id: previous?.id ?? newId ?? id(), archived: previous?.archived ?? false,
    createdAt: previous?.createdAt ?? now, updatedAt: now,
    cycle: previous?.cycle, dismissedCycle: previous?.dismissedCycle,
  };
  item.unit = item.unit.trim();
  for (const key of ['purchaseDate', 'lastPurchaseDate', 'manualPurchaseDate'] as const) {
    if (item[key] && item[key] !== previous?.[key]) assertPurchaseDay(item[key]);
  }
  if (item.lastPurchaseDate !== previous?.lastPurchaseDate || item.lastUnitPrice !== previous?.lastUnitPrice) {
    item.manualPurchaseDate = item.lastPurchaseDate;
    item.manualUnitPrice = item.lastUnitPrice;
  }
  if (item.kind === 'durable') {
    item.monitor = item.autoList = item.notify = false;
  }
  requireStock(previous || !data.stock.items.some(it => it.id === item.id), 'Ez a tétel már szerepel a leltárban.');
  requireStock(!previous || (item.kind === previous.kind && item.unit === previous.unit),
    'A tétel típusa és mértékegysége a mozgásnapló miatt utólag nem módosítható.');
  checkItem(item, new Set([...stockCategories, ...data.stock.categories]), new Set(data.stock.locations.map(it => it.id)));
  if (!previous) data = record(data, item, 0, 'Nyitókészlet');
  else {
    if (item.locationId !== previous.locationId) data = relocate(data, item.id, item.locationId);
    data = previous.quantity === item.quantity
      ? updateItem(data, item) : record(data, item, previous.quantity, 'Készletkorrekció');
    if (item.title !== previous.title) {
      const linkedIds = new Set<string>();
      const requests = data.stock.requests.map(req => {
        if (req.itemId !== item.id || !isOpen(req)) return req;
        linkedIds.add(req.id);
        return { ...req, title: item.title, updatedAt: now };
      });
      const shopping = data.shopping.map(it =>
        !it.completed && it.procurementId && linkedIds.has(it.procurementId) ? { ...it, title: item.title } : it);
      data = { stock: { ...data.stock, requests }, shopping };
    }
  }
  return replenish(data, item.id, item.autoList !== previous?.autoList);
}

export function archiveItem(data: StockData, itemId: string, archived: boolean): StockData {
  const item = findItem(data, itemId);
  if (archived) {
    requireStock(!data.stock.requests.some(req => req.itemId === itemId && isOpen(req)
      && (!req.automatic || req.ordered || req.received)), 'Előbb zárd le vagy töröld a nyitott beszerzést.');
  }
  return replenish(updateItem(data, { ...item, archived, updatedAt: new Date().toISOString() }), itemId);
}

type ManualMovement = 'Felhasználás' | 'Bevételezés' | 'Készletkorrekció' | 'Selejtezés';
export function moveStock(data: StockData, itemId: string, kind: ManualMovement, quantity: number, note?: string): StockData {
  const item = findItem(data, itemId);
  requireStock(!item.archived, 'Az archivált tételt előbb állítsd vissza.');
  checkQuantity(quantity, item.unit, kind !== 'Készletkorrekció');
  const next = kind === 'Készletkorrekció' ? quantity :
    roundStock(item.quantity + (kind === 'Bevételezés' ? quantity : -quantity));
  requireStock(next >= 0, 'Nincs ennyi a készleten.');
  return replenish(record(data, { ...item, quantity: next }, item.quantity, kind, { note }), itemId);
}

export function undoMovement(data: StockData, movementId: string): StockData {
  const movement = data.stock.movements.find(m => m.id === movementId);
  requireStock(movement && ['Felhasználás', 'Bevételezés', 'Készletkorrekció', 'Selejtezés'].includes(movement.kind),
    'Ez a készletmozgás nem vonható vissza.');
  const item = findItem(data, movement.itemId);
  requireStock(!item.archived && data.stock.movements.find(m => m.itemId === item.id)?.id === movementId,
    'Csak az utolsó készletművelet vonható vissza.');
  return replenish(record(data, { ...item, quantity: movement.previous }, item.quantity, 'Visszavonás',
    { undoOf: movementId, note: movement.kind }), item.id);
}

export function relocate(data: StockData, itemId: string, locationId?: string, note?: string): StockData {
  const item = findItem(data, itemId);
  if (item.locationId === locationId) return data;
  const before = locationPath(data.stock.locations, item.locationId) || 'Nincs megadva';
  const after = locationPath(data.stock.locations, locationId) || 'Nincs megadva';
  const path = before + ' → ' + after;
  return record(data, { ...item, locationId }, item.quantity, 'Áthelyezés', {
    note: (note ? note + ' · ' + path : path).slice(0, 2000),
  });
}

export function saveLocation(data: StockData, input: { id?: string; name: string; parentId?: string }): StockData {
  const name = input.name.trim();
  checkText(name, 100, 'helynév');
  const location: StorageLocation = { id: input.id ?? id(), name, parentId: input.parentId };
  requireStock(!input.id || data.stock.locations.some(loc => loc.id === input.id), 'A tárolási hely nem található.');
  requireStock(!data.stock.locations.some(loc => loc.id !== location.id && loc.parentId === location.parentId
    && normalizedName(loc.name) === normalizedName(name)), 'Már van ilyen nevű hely ezen a szinten.');
  const locations = replace(data.stock.locations, location);
  locationPath(locations, location.id);
  return { ...data, stock: { ...data.stock, locations } };
}

export function deleteLocation(data: StockData, locationId: string, replacementId?: string): StockData {
  requireStock(locationId !== replacementId && data.stock.locations.some(loc => loc.id === locationId),
    'Érvénytelen tárolási hely.');
  if (replacementId) locationPath(data.stock.locations, replacementId);
  for (const item of data.stock.items) {
    if (item.locationId === locationId) data = relocate(data, item.id, replacementId);
  }
  // Az alhelyek együtt költöznek. Egy másik ág vagy a legfelső szint lehet a cél.
  for (const loc of data.stock.locations) {
    if (loc.parentId === locationId) data = saveLocation(data, { ...loc, parentId: replacementId });
  }
  return { ...data, stock: { ...data.stock, locations: data.stock.locations.filter(loc => loc.id !== locationId) } };
}

export function saveCategory(data: StockData, name: string, oldName?: string): StockData {
  name = name.trim();
  checkText(name, 100, 'kategória');
  if (oldName) requireStock(data.stock.categories.includes(oldName), 'Csak saját kategória nevezhető át.');
  requireStock(![...stockCategories, ...data.stock.categories].some(category =>
    category !== oldName && normalizedName(category) === normalizedName(name)), 'Már létezik ilyen kategória.');
  const categories = oldName ? data.stock.categories.map(c => c === oldName ? name : c) : [...data.stock.categories, name];
  const items = oldName ? data.stock.items.map(i => i.category === oldName ? { ...i, category: name, updatedAt: new Date().toISOString() } : i) : data.stock.items;
  return { ...data, stock: { ...data.stock, categories, items } };
}

export function deleteCategory(data: StockData, name: string): StockData {
  requireStock(data.stock.categories.includes(name), 'Csak saját kategória törölhető.');
  const categories = data.stock.categories.filter(c => c !== name);
  const items = data.stock.items.map(i => i.category === name ? { ...i, category: 'Egyéb', updatedAt: new Date().toISOString() } : i);
  return { ...data, stock: { ...data.stock, categories, items } };
}

type RequestInput = {
  id?: string;
  itemId?: string;
  title: string;
  unit: string;
  quantity: number;
  unitPrice?: number;
};

export function saveRequest(data: StockData, input: RequestInput): StockData {
  const previous = input.id ? findRequest(data, input.id) : undefined;
  requireStock(!previous || isOpen(previous), 'A lezárt beszerzés nem szerkeszthető.');
  const itemId = previous ? previous.itemId : input.itemId;
  const item = itemId ? findItem(data, itemId) : undefined;
  requireStock(!item?.archived, 'Az archivált tételt előbb állítsd vissza.');
  const title = item?.title ?? input.title.trim();
  const unit = item?.unit ?? input.unit.trim();
  checkText(title, 160, 'megnevezés');
  checkQuantity(input.quantity, unit, true);
  checkPrice(input.unitPrice);
  requireStock(!previous || previous.quantity === input.quantity || previous.received < input.quantity,
    'Az igényelt mennyiség legyen nagyobb a már átvett mennyiségnél.');
  requireStock(!previous || unit === previous.unit, 'A beszerzés mértékegysége nem módosítható.');
  const now = new Date().toISOString();
  const changedAuto = previous?.automatic && previous.quantity !== input.quantity;
  const req: Procurement = {
    received: 0, listed: false, ordered: false, status: 'Javasolt',
    ...previous, id: previous?.id ?? id(), itemId, unit, title,
    unitPrice: input.unitPrice, quantity: input.quantity,
    createdAt: previous?.createdAt ?? now, updatedAt: now,
    automatic: !changedAuto && !!previous?.automatic,
    overrideCycle: changedAuto ? item?.cycle : previous?.overrideCycle,
  };
  data = updateRequest(data, req);
  return itemId ? replenish(data, itemId) : data;
}

export function requestAction(data: StockData, requestId: string,
  action: 'list' | 'order' | 'defer' | 'resume' | 'cancel', deferredUntil?: string,
): StockData {
  const previous = findRequest(data, requestId);
  requireStock(isOpen(previous), 'A beszerzést már lezártad.');
  const req: Procurement = { ...previous, deferredUntil: undefined, updatedAt: new Date().toISOString() };
  if (action === 'cancel') {
    req.status = 'Törölve';
    req.listed = false;
    if (req.itemId && (req.automatic || req.overrideCycle)) {
      const item = findItem(data, req.itemId);
      if (item.cycle) data = updateItem(data, { ...item, dismissedCycle: item.cycle });
    }
  } else {
    requireStock(!req.ordered, 'A megrendelést csak átvenni vagy törölni lehet.');
    if (action === 'defer') {
      requireStock(validDay(deferredUntil) && deferredUntil > dayKey(), 'A halasztáshoz jövőbeli dátumot adj meg.');
      req.status = 'Elhalasztva';
      req.listed = false;
      req.deferredUntil = deferredUntil;
    } else {
      if (action === 'resume') {
        requireStock(previous.status === 'Elhalasztva', 'Ez a tétel nincs elhalasztva.');
      } else {
        requireStock(effectiveStatus(previous) !== 'Elhalasztva', 'Előbb folytasd az elhalasztott beszerzést.');
      }
      req.listed = action === 'list';
      req.ordered = action === 'order';
      req.status = req.received > 0 ? 'Részben átvéve' : req.ordered ? 'Megrendelve'
        : req.listed ? 'Bevásárlólistán' : 'Javasolt';
    }
  }
  data = updateRequest(data, req);
  return req.itemId ? replenish(data, req.itemId) : data;
}

export function resizeShopping(data: StockData, shoppingId: string, quantity: number): StockData {
  const row = data.shopping.find(it => it.id === shoppingId);
  requireStock(row?.procurementId && !row.completed, 'Csak nyitott beszerzés mennyisége módosítható.');
  const req = findRequest(data, row.procurementId);
  checkQuantity(quantity, req.unit, true);
  return saveRequest(data, { ...req, quantity: roundStock(req.received + quantity) });
}

export function assertPurchaseDay(date: string) {
  requireStock(validDay(date), 'Érvénytelen vásárlási dátum.');
  requireStock(date <= dayKey(), 'A tényleges vásárlás vagy átvétel dátuma nem lehet jövőbeli.');
}

function accept(data: StockData, req: Procurement, quantity: number, amount: number | undefined,
  purchasedOn: string, purchaseGroupId: string, completedAt: string, batch?: StockMovement[],
): StockData {
  requireStock(isOpen(req) && effectiveStatus(req) !== 'Elhalasztva', 'A beszerzés lezárt vagy elhalasztott.');
  checkQuantity(quantity, req.unit, true);
  requireStock(quantity <= remaining(req), 'Nem vehetsz át többet a hátralévő mennyiségnél.');
  assertPurchaseDay(purchasedOn);
  if (amount !== undefined) {
    requireStock(Number.isSafeInteger(amount) && amount >= 1, 'A tényleges költség legalább 1 egész forint legyen vagy maradjon üresen.');
    checkPrice(roundStock(amount / quantity));
  }
  const open = data.shopping.find(row => row.procurementId === req.id && !row.completed);
  const full = remaining(req) === quantity;
  const purchase: ShoppingItem = {
    id: full && open ? open.id : id(), title: open?.title ?? req.title,
    category: open?.category ?? 'háztartás', note: open?.note,
    stockUnit: req.unit, stockQuantity: quantity, procurementId: req.id,
    quantity: String(quantity).replace('.', ',') + ' ' + req.unit,
    amount, completed: true, completedAt, purchaseGroupId, purchasedOn,
    createdAt: open?.createdAt ?? completedAt,
  };
  data = { ...data, shopping: replace(data.shopping, purchase) };
  const received = roundStock(req.received + quantity);
  data = updateRequest(data, {
    ...req, received, status: full ? 'Átvéve' : 'Részben átvéve',
    deferredUntil: undefined, listed: !full && req.listed, updatedAt: completedAt,
  });
  if (!req.itemId) return data;
  const item = findItem(data, req.itemId);
  requireStock(!item.archived, 'Az archivált tételt előbb állítsd vissza.');
  const unitPrice = amount === undefined ? undefined : roundStock(amount / quantity);
  const latest = (item.lastPurchaseDate ?? '') <= purchasedOn;
  const next = {
    ...item, quantity: roundStock(item.quantity + quantity),
    lastPurchaseDate: latest ? purchasedOn : item.lastPurchaseDate,
    lastUnitPrice: latest ? unitPrice : item.lastUnitPrice,
  };
  data = record(data, next, item.quantity, 'Beszerzés', {
    requestId: req.id, shoppingId: purchase.id, purchaseDate: purchasedOn, unitPrice,
  }, batch);
  return batch ? data : replenish(data, item.id);
}

export function receive(data: StockData, requestId: string, quantity: number, amount?: number,
  purchasedOn = dayKey(), expectedReceived?: number,
): StockData {
  const req = findRequest(data, requestId);
  requireStock(expectedReceived === undefined || req.received === expectedReceived,
    'Az átvett mennyiség közben módosult. Nyisd meg újra a beszerzést.');
  return accept(data, req, quantity, amount, purchasedOn, id(), new Date().toISOString());
}

export function completeShopping(data: StockData, ids: string[], purchasedOn: string, purchaseGroupId = id()): StockData {
  assertPurchaseDay(purchasedOn);
  const selected = new Set(ids);
  const completedAt = new Date().toISOString();
  const affected = new Set<string>();
  const batch: StockMovement[] = [];
  for (const row of data.shopping) {
    if (!selected.has(row.id) || row.completed || !row.procurementId) continue;
    const req = findRequest(data, row.procurementId);
    requireStock(req.listed && row.stockQuantity === remaining(req) && req.unit === row.stockUnit,
      'A beszerzési igény eltér a listától. Ellenőrizd a mennyiséget.');
    // Egy nagyobb csoport miatt se másoljuk át minden egyes tételnél a teljes naplót.
    data = accept(data, req, row.stockQuantity, row.amount, purchasedOn, purchaseGroupId, completedAt, batch);
    if (req.itemId) affected.add(req.itemId);
  }
  if (batch.length) {
    data = { ...data, stock: { ...data.stock, movements: batch.reverse().concat(data.stock.movements) } };
  }
  for (const itemId of affected) data = replenish(data, itemId);
  const shopping = data.shopping.map(row =>
    selected.has(row.id) && !row.completed && !row.procurementId
      ? { ...row, completed: true, completedAt, purchaseGroupId, purchasedOn }
      : row);
  return { ...data, shopping };
}

// A módosított vásárlási dátumot és tényleges árat a bevételezéshez is átvezetjük.
// A mozgás eredeti dátuma és mennyisége változatlan marad.
export function syncShoppingDetails(data: StockData, revertedItemId?: string): StockData {
  const rows = new Map(data.shopping.filter(row => row.procurementId && row.completed).map(row => [row.id, row]));
  const undone = new Set(data.stock.movements.flatMap(m => m.undoOf ? [m.undoOf] : []));
  const latest = new Map<string, StockMovement>();
  const changed = new Set(revertedItemId ? [revertedItemId] : []);
  const movements = data.stock.movements.map(m => {
    if (m.kind !== 'Beszerzés' || undone.has(m.id)) return m;
    const row = m.shoppingId ? rows.get(m.shoppingId) : undefined;
    if (row && row.procurementId === m.requestId) {
      const unitPrice = row.amount === undefined ? undefined : roundStock(row.amount / m.change);
      checkPrice(unitPrice);
      if (m.unitPrice !== unitPrice || m.purchaseDate !== row.purchasedOn) {
        if (row.purchasedOn !== m.purchaseDate) assertPurchaseDay(row.purchasedOn!);
        changed.add(m.itemId);
        m = { ...m, unitPrice, purchaseDate: row.purchasedOn };
      }
    }
    const last = latest.get(m.itemId);
    if (!last || (last.purchaseDate ?? '') < (m.purchaseDate ?? '')) latest.set(m.itemId, m);
    return m;
  });
  if (!changed.size) return data;
  const items = data.stock.items.map(item => {
    if (!changed.has(item.id)) return item;
    const last = latest.get(item.id);
    return last && (last.purchaseDate ?? '') >= (item.manualPurchaseDate ?? '')
      ? { ...item, lastPurchaseDate: last.purchaseDate, lastUnitPrice: last.unitPrice }
      : { ...item, lastPurchaseDate: item.manualPurchaseDate, lastUnitPrice: item.manualUnitPrice };
  });
  return { ...data, stock: { ...data.stock, movements, items } };
}

export function undoShopping(data: StockData, shoppingId: string): StockData {
  const row = data.shopping.find(it => it.id === shoppingId);
  if (!row?.completed) return data;
  return {...undoLine(data, row), undonePurchase: row};
}

function undoLine(data: StockData, row: ShoppingItem): StockData {
  const shoppingId = row.id;
  if (!row.procurementId) return {
    ...data, shopping: data.shopping.map(it => it.id === row.id ? {
      ...it, completed: false, completedAt: undefined, purchaseGroupId: undefined, purchasedOn: undefined,
    } : it),
  };
  const req = findRequest(data, row.procurementId);
  const quantity = row.stockQuantity;
  requireStock(quantity && quantity <= req.received, 'Érvénytelen átvett mennyiség.');
  const received = roundStock(req.received - quantity);
  const cancelled = req.status === 'Törölve';
  const deferred = req.status === 'Elhalasztva';
  const listed = !cancelled && !deferred && !req.ordered;
  const next: Procurement = {
    ...req, received, listed, updatedAt: new Date().toISOString(),
    status: cancelled || deferred ? req.status : received ? 'Részben átvéve'
      : req.ordered ? 'Megrendelve' : 'Bevásárlólistán',
  };
  data = { ...data, shopping: data.shopping.filter(it => it.id !== shoppingId) };
  if (!req.itemId) return updateRequest(data, next, row);
  const item = findItem(data, req.itemId);
  const movement = data.stock.movements.find(m => m.shoppingId === row.id && m.kind === 'Beszerzés');
  requireStock(movement && movement.change === quantity, 'Hiányzó beszerzési mozgás.');
  requireStock(item.quantity >= quantity, 'A vásárlásból már felhasználtál. Visszavonás előtt ellenőrizd a készletet.');
  requireStock(!item.archived || cancelled, 'Az archivált tételt előbb állítsd vissza.');
  data = record(data, {
    ...item, quantity: roundStock(item.quantity - quantity),
    lastPurchaseDate: undefined, lastUnitPrice: undefined,
  }, item.quantity, 'Visszavonás', { undoOf: movement.id, note: 'Beszerzés' });
  // Ha újabb igény is keletkezett közben, az automatikus javaslatot újraszámoljuk.
  if (next.automatic && !next.ordered && !cancelled) {
    const pending = data.stock.requests.find(r => r.itemId === item.id && r.id !== req.id
      && r.automatic && !r.ordered && isOpen(r));
    if (pending?.received) next.automatic = false;
    else if (pending) data = updateRequest(data, {
      ...pending, status: 'Törölve', listed: false, deferredUntil: undefined, updatedAt: new Date().toISOString(),
    });
  }
  data = updateRequest(data, next, row);
  return replenish(syncShoppingDetails(data, item.id), item.id);
}

export function deleteShopping(data: StockData, shoppingId: string): StockData {
  const row = data.shopping.find(it => it.id === shoppingId);
  if (!row) return data;
  if (!row.completed && row.procurementId) return requestAction(data, row.procurementId, 'cancel');
  if (row.completed && row.procurementId) {
    const req = findRequest(data, row.procurementId);
    data = updateRequest(data, { ...req, removedQuantity: roundStock((req.removedQuantity ?? 0) + (row.stockQuantity ?? 0)) });
  }
  return { ...data, shopping: data.shopping.filter(item => item.id !== shoppingId) };
}

export function clearCompleted(data: StockData): StockData {
  const requests = data.stock.requests.map(req => req.received
    ? { ...req, removedQuantity: req.received } : req);
  return { stock: { ...data.stock, requests }, shopping: data.shopping.filter(row => !row.completed) };
}
