import { dayKey, ShoppingItem, validDay } from './types';

export const stockCategories = [
  'Tisztálkodás', 'Szájápolás', 'Takarítás', 'Mosás', 'Háztartási fogyóeszközök',
  'Konyha', 'Élelmiszerek', 'Egészségügyi eszközök', 'Vitaminok és étrend-kiegészítők',
  'Autóápolás', 'Szerszámok', 'Alkatrészek', 'Elektronika', 'Háztartási gépek',
  'Edzőfelszerelések', 'Kerti eszközök', 'Ruházat', 'Egyéb',
];
const wholeUnits = ['db', 'csomag', 'doboz', 'flakon', 'tekercs', 'pár'];
export const units = [...wholeUnits, 'kg', 'g', 'liter', 'ml', 'méter'];
export const conditions = [
  'Új', 'Használatban', 'Tartalék', 'Javításra vár', 'Kölcsönadva', 'Használaton kívül', 'Selejtezve', 'Eladva',
];

export type InventoryItem = {
  id: string;
  title: string;
  kind: 'consumable' | 'durable';
  unit: string;
  quantity: number;
  category: string;
  locationId?: string;
  brand?: string;
  model?: string;
  barcode?: string;
  store?: string;
  url?: string;
  note?: string;
  purchaseDate?: string;
  purchasePrice?: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  minimum: number;
  target: number;
  monitor: boolean;
  autoList: boolean;
  notify: boolean;
  packSize?: number;
  lastPurchaseDate?: string;
  lastUnitPrice?: number;
  // A kézzel megadott alapértékek az első vásárlás visszavonásakor is visszaállíthatók.
  manualPurchaseDate?: string;
  manualUnitPrice?: number;
  manufacturer?: string;
  condition?: string;
  maintenanceFrequency?: string;
  cycle?: string;
  dismissedCycle?: string;
};

export type StorageLocation = { id: string; name: string; parentId?: string };
export const movementKinds = [
  'Nyitókészlet', 'Felhasználás', 'Bevételezés', 'Beszerzés', 'Készletkorrekció',
  'Selejtezés', 'Áthelyezés', 'Visszavonás',
] as const;
export type StockMovement = {
  id: string;
  itemId: string;
  kind: typeof movementKinds[number];
  at: string;
  previous: number;
  change: number;
  quantity: number;
  unit: string;
  note?: string;
  requestId?: string;
  shoppingId?: string;
  undoOf?: string;
  purchaseDate?: string;
  unitPrice?: number;
};
export const requestStatuses = [
  'Javasolt', 'Bevásárlólistán', 'Megrendelve', 'Részben átvéve', 'Átvéve', 'Elhalasztva', 'Törölve',
] as const;
export type Procurement = {
  id: string;
  itemId?: string;
  title: string;
  unit: string;
  quantity: number;
  received: number;
  unitPrice?: number;
  status: typeof requestStatuses[number];
  automatic: boolean;
  ordered: boolean;
  listed: boolean;
  deferredUntil?: string;
  createdAt: string;
  updatedAt: string;
  overrideCycle?: string;
  // A törölt vásárlási előzmények mennyiségét őrizzük, a beszerzés maga ettől még megtörtént.
  removedQuantity?: number;
};

export type StockState = {
  items: InventoryItem[];
  movements: StockMovement[];
  requests: Procurement[];
  locations: StorageLocation[];
  categories: string[];
};
export type StockData = { stock: StockState; shopping: ShoppingItem[]; undonePurchase?: ShoppingItem };
export function emptyStock(): StockState {
  return { items: [], movements: [], requests: [], locations: [], categories: [] };
}

export function requireStock(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
export function normalizedName(text: string) {
  return text.trim().toLocaleLowerCase('hu-HU');
}
export function checkText(text: unknown, max: number, label: string): asserts text is string {
  requireStock(typeof text === 'string' && text.trim() && text.length <= max,
    'A(z) ' + label + ' kitöltése kötelező, legfeljebb ' + max + ' karakterrel.');
}
export function roundStock(value: number) {
  return Math.round(value * 1000) / 1000;
}
export function checkQuantity(value: number, unit: string, positive = false): number {
  checkText(unit, 40, 'mértékegység');
  requireStock(Number.isFinite(value) && value >= 0 && value <= 999999999 && (!positive || value > 0),
    positive ? 'A mennyiség legyen pozitív szám (legfeljebb 999 999 999).' : 'A mennyiség 0 és 999 999 999 közötti szám legyen.');
  requireStock(!wholeUnits.includes(normalizedName(unit)) || Number.isInteger(value),
    'Ehhez a mértékegységhez egész mennyiség szükséges.');
  requireStock(roundStock(value) === value, 'A mennyiség legfeljebb három tizedesjegyű lehet.');
  return value;
}
export function parseQuantity(text: string, unit: string) {
  const cleaned = text.trim().replace(',', '.');
  requireStock(/^(?:\d+|\d*\.\d{1,3})$/.test(cleaned), 'Érvényes mennyiséget adj meg legfeljebb három tizedesjeggyel.');
  return checkQuantity(Number(cleaned), unit);
}
export function checkPrice(value?: number) {
  requireStock(value === undefined || (Number.isFinite(value) && value >= 0 && value <= 999999999999 && roundStock(value) === value),
    'A megadott ár érvénytelen. Legfeljebb három tizedesjegyet adhatsz meg.');
}
export function isLow(item: InventoryItem) {
  return !item.archived && item.kind === 'consumable' && item.monitor && item.quantity <= item.minimum;
}
export function stockStatus(item: InventoryItem) {
  if (!item.monitor || item.kind !== 'consumable' || item.archived) return 'Figyelés kikapcsolva';
  if (!item.quantity) return 'Elfogyott';
  if (item.quantity < item.minimum) return 'Minimum alatt';
  return item.quantity === item.minimum ? 'Minimumon' : 'Megfelelő';
}
export function remaining(req: Procurement) {
  return roundStock(req.quantity - req.received);
}
export function isOpen(req: Procurement) {
  return req.status !== 'Átvéve' && req.status !== 'Törölve';
}
export function effectiveStatus(req: Procurement, today = dayKey()): Procurement['status'] {
  if (req.status === 'Elhalasztva' && req.deferredUntil && req.deferredUntil <= today) {
    return req.received > 0 ? 'Részben átvéve' : 'Javasolt';
  }
  return req.status;
}
export function isNeeded(req: Procurement, today = dayKey()) {
  return isOpen(req) && !req.ordered && effectiveStatus(req, today) !== 'Elhalasztva';
}
export function isOrdered(req: Procurement) {
  return isOpen(req) && req.ordered;
}
export function stockCounts(stock: StockState, today = dayKey()) {
  let out = 0, low = 0, needed = 0, ordered = 0;
  for (const item of stock.items) {
    if (isLow(item)) item.quantity === 0 ? out++ : low++;
  }
  for (const req of stock.requests) {
    if (isNeeded(req, today)) needed++;
    if (isOrdered(req)) ordered++;
  }
  return { out, low, needed, ordered };
}

// Ezred egységben számolva a 0,3 / 0,1 is pontosan három csomag.
export function suggestedQuantity(item: InventoryItem, orderedQuantity: number) {
  const missing = Math.max(0, Math.round((item.target - item.quantity - orderedQuantity) * 1000));
  const size = item.packSize ? Math.round(item.packSize * 1000) : 1;
  return Math.ceil(missing / size) * size / 1000;
}

export function automaticQuantity(item: InventoryItem, ordered: number, received: number, manualOverride: boolean) {
  if (received) {
    // A megkezdett beszerzés minimum felett is folytatódhat. A kiszerelésre
    // az igény teljes mennyiségét kerekítjük, nem a maradék részcsomagot.
    const total = suggestedQuantity(item, ordered - received);
    return Math.max(0, roundStock(total - received));
  }
  return item.cycle && !manualOverride && item.dismissedCycle !== item.cycle
    ? suggestedQuantity(item, ordered) : 0;
}

export function stockAlerts(stock: StockState, today = dayKey(), includeDeferred = false) {
  const pending = new Map<string, Procurement>();
  for (const req of stock.requests) {
    if (!req.itemId || !isOpen(req) || req.ordered) continue;
    if (!pending.has(req.itemId) || req.automatic || req.overrideCycle) pending.set(req.itemId, req);
  }
  return stock.items.flatMap(item => {
    const req = pending.get(item.id);
    if (!isLow(item) || !item.cycle || !item.notify || !req || item.dismissedCycle === item.cycle ||
        (!includeDeferred && !isNeeded(req, today))) return [];
    return [{
      itemId: item.id, requestId: req.id, title: item.title, quantity: item.quantity, unit: item.unit,
      suggested: remaining(req), deferredUntil: req.deferredUntil,
      cycle: item.cycle + (req.deferredUntil ? '-' + req.deferredUntil : ''),
    }];
  });
}

export function locationPath(locations: StorageLocation[], locationId?: string): string {
  const path: string[] = [];
  const seen = new Set<string>();
  while (locationId) {
    const location = locations.find(node => node.id === locationId);
    requireStock(location && !seen.has(locationId), 'A tárolási hely nem található vagy körkörös lenne a hierarchia.');
    seen.add(locationId);
    path.unshift(location.name);
    locationId = location.parentId;
  }
  return path.join(' / ');
}

export function checkItem(item: InventoryItem, categories: Set<string>, locations: Set<string>) {
  checkText(item.title, 160, 'megnevezés');
  checkText(item.unit, 40, 'mértékegység');
  requireStock(['consumable', 'durable'].includes(item.kind), 'A leltári tétel típusa hibás.');
  requireStock(categories.has(item.category), 'A leltári kategória nem található.');
  requireStock(item.locationId === undefined || locations.has(item.locationId), 'A megadott tárolási hely nem található.');
  for (const amount of [item.minimum, item.target, item.quantity]) checkQuantity(amount, item.unit);
  if (item.packSize !== undefined) checkQuantity(item.packSize, item.unit, true);
  for (const flag of [item.monitor, item.autoList, item.notify, item.archived]) {
    requireStock(typeof flag === 'boolean', 'Érvénytelen leltári beállítás.');
  }
  if (item.kind === 'consumable' && (item.monitor || item.autoList)) {
    requireStock(item.target > item.minimum, 'Figyelt készletnél a célkészlet legyen nagyobb a minimumnál.');
    checkQuantity(suggestedQuantity({ ...item, quantity: 0 }, 0), item.unit);
  }
  requireStock(item.condition === undefined || conditions.includes(item.condition), 'Érvénytelen állapot.');
  for (const key of ['brand', 'model', 'barcode', 'store', 'manufacturer', 'maintenanceFrequency', 'note', 'url'] as const) {
    const value = item[key];
    requireStock(value === undefined || (typeof value === 'string' && value.length <= (key === 'note' || key === 'url' ? 2000 : 240)),
      'Túl hosszú vagy érvénytelen adat a leltári tételen.');
  }
  requireStock(!item.url || /^https?:\/\/[^\s]+$/i.test(item.url), 'A webcím http:// vagy https:// kezdetű legyen.');
  for (const date of [item.purchaseDate, item.lastPurchaseDate, item.manualPurchaseDate]) {
    requireStock(date === undefined || validDay(date), 'Érvénytelen beszerzési dátum.');
  }
  checkPrice(item.purchasePrice);
  checkPrice(item.lastUnitPrice);
  checkPrice(item.manualUnitPrice);
}
