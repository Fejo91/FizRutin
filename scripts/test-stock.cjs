const assert = require('node:assert/strict');
require('./register-ts.cjs');
const s = require('../src/home/stock.ts');

const today = '2026-07-12';
const blank = () => ({ stock: s.emptyStock(), shopping: [] });
const toothpaste = overrides => s.saveItem(blank(), {
  title: 'Fogkrém', quantity: 3, minimum: 2, target: 5, autoList: true, ...overrides,
}, 't');
const amount = data => data.stock.items.find(i => i.id === 't').quantity;
const open = data => data.stock.requests.filter(s.isOpen);
const list = data => data.shopping.filter(i => !i.completed);
const purchases = data => data.shopping.filter(i => i.completed);
const use = (data, quantity = 1) => s.moveStock(data, 't', 'Felhasználás', quantity);
const copy = data => JSON.parse(JSON.stringify(data));
function check(data) {
  const { stock, shopping } = copy(data);
  assert.deepEqual(s.validateStock(stock, shopping), stock);
}
function test(label, fn) {
  const result = fn();
  check(result);
  console.log('OK:', label);
}

test('Nyitókészlet, minimum, elfogyás; azonos ciklusban egy frissülő igény', () => {
  const start = toothpaste();
  const original = copy(start);
  assert.equal(s.stockStatus(start.stock.items[0]), 'Megfelelő');
  assert.equal(open(start).length, 0);
  assert.equal(start.stock.movements[0].kind, 'Nyitókészlet');
  let data = use(start);
  const req = open(data)[0];
  const row = list(data)[0];
  const cycle = s.stockAlerts(data.stock)[0].cycle;
  assert.equal(s.stockStatus(data.stock.items[0]), 'Minimumon');
  assert.equal(req.status, 'Bevásárlólistán');
  assert.equal(row.stockQuantity, 3);
  assert.equal(row.procurementId, req.id);
  assert.deepEqual(s.stockCounts(data.stock), { out: 0, low: 1, needed: 1, ordered: 0 });
  data = use(data);
  assert.equal(s.stockStatus(data.stock.items[0]), 'Minimum alatt');
  assert.equal(list(data)[0].stockQuantity, 4);
  data = use(data);
  assert.equal(s.stockStatus(data.stock.items[0]), 'Elfogyott');
  assert.equal(list(data).length, 1);
  assert.equal(list(data)[0].id, row.id);
  assert.equal(open(data).length, 1);
  assert.equal(open(data)[0].id, req.id);
  assert.equal(req.quantity, 3);
  assert.equal(s.stockAlerts(copy(data).stock)[0].cycle, cycle);
  assert.equal(s.stockAlerts(data.stock)[0].suggested, 5);
  assert.throws(() => use(data), /Nincs ennyi/);
  const last = data.stock.movements[0];
  data = s.undoMovement(data, last.id);
  assert.equal(amount(data), 1);
  assert.equal(data.stock.movements[0].undoOf, last.id);
  assert.throws(() => s.undoMovement(data, last.id));
  data = s.moveStock(data, 't', 'Bevételezés', 2);
  assert.equal(open(data).length, 0);
  assert.equal(list(data).length, 0);
  data = use(data);
  assert.notEqual(s.stockAlerts(data.stock)[0].cycle, cycle);
  assert.deepEqual(copy(start), original);
  return data;
});

test('Megrendelés, további fogyás, részátvétel, dupla érintés és visszavonás', () => {
  let data = toothpaste({ quantity: 2, lastUnitPrice: 740 });
  const req = open(data)[0];
  assert.equal(req.unitPrice * req.quantity, 2220);
  assert.equal(list(data)[0].amount, undefined);
  data = s.requestAction(data, req.id, 'order');
  assert.equal(amount(data), 2);
  assert.equal(list(data).length, 0);
  assert.equal(open(data)[0].status, 'Megrendelve');
  assert.equal(s.stockAlerts(data.stock).length, 0);
  data = use(data);
  assert.equal(list(data)[0].stockQuantity, 1);
  assert.deepEqual(s.stockCounts(data.stock), { out: 0, low: 1, needed: 1, ordered: 1 });
  data = s.receive(data, req.id, 1, 770, today, 0);
  assert.equal(amount(data), 2);
  assert.equal(data.stock.requests.find(r => r.id === req.id).status, 'Részben átvéve');
  assert.equal(list(data)[0].stockQuantity, 1);
  assert.throws(() => s.receive(data, req.id, 1, 770, today, 0), /közben/);
  data = s.receive(data, req.id, 2, 1500, today, 1);
  assert.equal(amount(data), 4);
  assert.equal(data.stock.items[0].lastUnitPrice, 750);
  assert.equal(purchases(data).length, 2);
  assert.equal(open(data).length, 0);
  assert.throws(() => s.receive(data, req.id, 2));
  check(data);
  const row = purchases(data)[0];
  data = s.undoShopping(data, row.id);
  assert.equal(amount(data), 2);
  assert.equal(data.stock.items[0].lastUnitPrice, 770);
  assert.equal(s.remaining(open(data).find(r => r.id === req.id)), 2);
  assert.equal(list(data)[0].stockQuantity, 1);
  assert.equal(s.undoShopping(data, row.id), data);
  return data;
});

test('Részvásárlás a boltban, csomagra kerekítés, ár és dátum, előzmény törlése', () => {
  let data = toothpaste({ quantity: 2, packSize: 2 });
  const req = open(data)[0];
  assert.equal(req.quantity, 4);
  data = s.receive(data, req.id, 1, 620, today);
  assert.equal(list(data)[0].stockQuantity, 3);
  const first = purchases(data)[0];
  data = s.completeShopping(data, [list(data)[0].id], today);
  assert.equal(amount(data), 6);
  assert.equal(purchases(data).length, 2);
  const rows = data.shopping.map(i => i.id !== first.id ? { ...i, amount: 2100, purchasedOn: '2026-07-13' } : i);
  data = s.syncShoppingDetails({ ...data, shopping: rows });
  assert.equal(data.stock.items[0].lastUnitPrice, 700);
  assert.equal(data.stock.items[0].lastPurchaseDate, '2026-07-13');
  check(data);
  data = s.deleteShopping(data, first.id);
  assert.equal(amount(data), 6);
  check(data);
  data = s.clearCompleted(data);
  assert.equal(amount(data), 6);
  assert.equal(data.shopping.length, 0);
  assert.equal(data.stock.requests[0].received, 4);
  return data;
});

test('Kézi utolsó beszerzés megőrzése és visszaállítása vásárlás visszavonásakor', () => {
  const baseline = { lastPurchaseDate: '2026-03-01', lastUnitPrice: 740 };
  let data = toothpaste({ quantity: 2, ...baseline });
  const row = list(data)[0];
  data = s.receive(data, row.procurementId, 3, 2400, today);
  assert.equal(data.stock.items[0].lastUnitPrice, 800);
  data = s.undoShopping(data, row.id);
  assert.equal(data.stock.items[0].lastUnitPrice, 740);
  assert.equal(data.stock.items[0].lastPurchaseDate, baseline.lastPurchaseDate);
  data = s.completeShopping(data, [row.id], today);
  data = s.saveItem(data, { id: 't', title: 'Fogkrém', lastPurchaseDate: '2026-08-01', lastUnitPrice: 820 });
  data = s.syncShoppingDetails({ ...data, shopping: data.shopping.map(i => ({ ...i, amount: 2700 })) });
  assert.equal(data.stock.items[0].lastUnitPrice, 820);
  assert.equal(data.stock.items[0].lastPurchaseDate, '2026-08-01');
  return data;
});

test('Vegyes csoportos vásárlás, ismételt pipa, negatív készlet tiltása', () => {
  let data = s.saveItem(toothpaste({ quantity: 2 }), { title: 'Só', autoList: true, quantity: 0, target: 1 }, 's');
  const old = { id: 'legacy', title: 'Víz', quantity: 'egy rekesz', category: 'élelmiszer', createdAt: new Date().toISOString(), completed: false };
  data.shopping = [...data.shopping, old].map((row, i) => ({ ...row, amount: [400, 1800, 1000][i] }));
  const ids = data.shopping.map(row => row.id);
  data = s.completeShopping(data, [...ids, ...ids], today, 'bolt');
  data = s.completeShopping(data, ids, today, 'bolt2');
  assert.equal(purchases(data).length, 3);
  assert.ok(purchases(data).every(i => i.purchaseGroupId === 'bolt'));
  assert.equal(purchases(data).reduce((sum, i) => sum + i.amount, 0), 3200);
  assert.equal(data.stock.movements.filter(m => m.kind === 'Beszerzés').length, 2);
  assert.equal(amount(data), 5);
  assert.equal(data.stock.items.find(i => i.id === 's').quantity, 1);
  check(data);
  data = s.undoShopping(data, old.id);
  assert.equal(list(data)[0].quantity, 'egy rekesz');
  const linked = purchases(data).find(i => i.title === 'Fogkrém');
  data = s.undoShopping(data, linked.id);
  assert.equal(amount(data), 2);
  assert.equal(list(data).length, 2);
  data = s.completeShopping(data, [linked.id], today);
  data = use(data, 4);
  assert.throws(() => s.undoShopping(data, linked.id), /felhasználtál/);
  return data;
});

test('Kézi mennyiség felülírja az automatikusat; törlés után a ciklus végéig nincs új javaslat', () => {
  let data = toothpaste({ quantity: 2 });
  const rowId = list(data)[0].id;
  data = s.resizeShopping(data, rowId, 6);
  data = use(data);
  assert.equal(open(data).length, 1);
  assert.equal(open(data)[0].automatic, false);
  assert.equal(list(data)[0].stockQuantity, 6);
  data = s.completeShopping(data, [rowId], today);
  data = s.undoShopping(data, rowId);
  assert.equal(open(data).length, 1);
  assert.equal(list(data)[0].stockQuantity, 6);
  data = s.deleteShopping(data, rowId);
  data = use(data);
  assert.equal(open(data).length, 0);
  assert.equal(s.stockAlerts(data.stock).length, 0);
  return data;
});

test('Kézi, leltártól független igény és halasztott javaslat', () => {
  let data = toothpaste({ quantity: 0, autoList: false });
  const req = open(data)[0];
  const until = '2999-12-31';
  data = s.requestAction(data, req.id, 'defer', until);
  assert.equal(s.stockAlerts(data.stock).length, 0);
  assert.equal(s.stockAlerts(data.stock, today, true)[0].deferredUntil, until);
  assert.equal(s.stockAlerts(data.stock, until).length, 1);
  assert.equal(s.effectiveStatus(open(data)[0], until), 'Javasolt');
  assert.throws(() => s.receive(data, req.id, 1));
  data = s.requestAction(data, req.id, 'resume');
  data = s.requestAction(data, req.id, 'list');
  data = s.requestAction(data, req.id, 'list');
  assert.equal(list(data).length, 1);
  data = s.saveRequest(data, { title: 'Ajándék', unit: 'db', quantity: 2, unitPrice: 1000 });
  const manual = open(data).find(r => !r.itemId);
  data = s.receive(data, manual.id, 2);
  assert.equal(purchases(data)[0].amount, undefined);
  assert.equal(amount(data), 0);
  data = s.undoShopping(data, purchases(data)[0].id);
  assert.equal(list(data).length, 2);
  return data;
});

test('Tizedesvessző, törtegység, egész darabok, hibás és negatív értékek', () => {
  assert.equal(s.parseQuantity(' 0,125 ', 'kg'), 0.125);
  assert.equal(s.parseQuantity('0.5', 'egyedi'), 0.5);
  for (const invalid of ['0,1', '-1', '', '1,22.3', '1e3', 'NaN']) {
    assert.throws(() => s.parseQuantity(invalid, 'db'));
  }
  assert.throws(() => toothpaste({ quantity: -1 }));
  assert.throws(() => toothpaste({ target: 2 }));
  let data = toothpaste({ quantity: 0.3, unit: 'kg', minimum: 0.2, target: 0.5, packSize: 0.1 });
  data = use(data, 0.1);
  assert.equal(amount(data), 0.2);
  assert.equal(list(data)[0].stockQuantity, 0.3);
  data = s.receive(data, open(data)[0].id, 0.1, 100, today);
  assert.equal(list(data)[0].stockQuantity, 0.2);
  data = s.completeShopping(data, [list(data)[0].id], today);
  assert.equal(amount(data), 0.5);
  return data;
});

test('Tárolási helyek és kategóriák; átnevezés, ciklus tiltása, áthelyezés, archiválás', () => {
  let data = s.saveCategory(blank(), 'Műszerek');
  data = s.saveLocation(data, { name: 'Udvar' });
  const yard = data.stock.locations[0];
  data = s.saveLocation(data, { name: 'Műhely', parentId: yard.id });
  const shop = data.stock.locations[0];
  data = s.saveLocation(data, { name: 'Polc', parentId: shop.id });
  const shelf = data.stock.locations[0];
  assert.throws(() => s.saveLocation(data, { ...yard, parentId: shelf.id }));
  assert.throws(() => s.deleteLocation(data, yard.id, shelf.id));
  data = s.saveItem(data, { title: 'Mérő', kind: 'durable', category: 'Műszerek', quantity: 1, locationId: shop.id }, 'm');
  data = s.saveLocation(data, { ...shop, name: 'Garázs' });
  assert.equal(s.locationPath(data.stock.locations, shelf.id), 'Udvar / Garázs / Polc');
  data = s.deleteLocation(data, shop.id, yard.id);
  assert.equal(s.locationPath(data.stock.locations, shelf.id), 'Udvar / Polc');
  assert.equal(data.stock.items[0].locationId, yard.id);
  assert.equal(data.stock.movements[0].kind, 'Áthelyezés');
  data = s.saveCategory(data, 'Mérőműszerek', 'Műszerek');
  assert.equal(data.stock.items[0].category, 'Mérőműszerek');
  data = s.deleteCategory(data, 'Mérőműszerek');
  assert.equal(data.stock.items[0].category, 'Egyéb');
  data = s.archiveItem(data, 'm', true);
  assert.throws(() => s.moveStock(data, 'm', 'Felhasználás', 1));
  return s.archiveItem(data, 'm', false);
});

test('Sérült import: hiányzó kapcsolat, ismétlődő azonosító, eltérő összeg, napló', () => {
  const linked = toothpaste({ quantity: 2 });
  assert.throws(() => s.validateStock({ ...linked.stock, requests: [] }, []));
  const bought = s.receive(linked, open(linked)[0].id, 1, 790);
  const corrupt = [
    x => x.shopping[0].procurementId = 'missing',
    x => x.stock.requests.push({ ...x.stock.requests[0], id: 'dupe' }),
    x => x.shopping.push(x.shopping[0]),
    x => x.stock.items[0].quantity++,
    x => x.stock.movements[0].change++,
    x => x.shopping[0].amount++,
    x => x.shopping[1].stockQuantity++,
    x => x.stock.categories.push('egyéb'),
  ];
  for (const mutate of corrupt) {
    const data = copy(bought);
    mutate(data);
    assert.throws(() => s.validateStock(data.stock, data.shopping));
  }
  return bought;
});

// Időkorlát helyett mérés: a futtatógép terhelése és a készülék teljesítménye eltérhet.
{
  const sample = toothpaste({ quantity: 300 });
  const stock = s.emptyStock();
  for (let i = 0; i < 2000; i++) {
    const itemId = 'sample-' + i;
    stock.items.push({ ...sample.stock.items[0], id: itemId, title: 'Termék ' + i, quantity: 286 });
    for (let j = 14; j >= 0; j--) {
      stock.movements.push({
        ...sample.stock.movements[0], id: itemId + '-' + j, itemId,
        kind: j ? 'Felhasználás' : 'Nyitókészlet', previous: j ? 301 - j : 0,
        change: j ? -1 : 300, quantity: 300 - j,
      });
    }
  }
  const start = performance.now();
  const json = JSON.stringify(stock);
  let data = { stock: s.validateStock(JSON.parse(json), []), shopping: [] };
  const loaded = performance.now();
  for (let i = 0; i < 100; i++) data = s.moveStock(data, 'sample-0', 'Felhasználás', 1);
  const changed = performance.now();
  assert.equal(data.stock.items[0].quantity, 186);
  assert.equal(stock.items[0].quantity, 286);
  assert.equal(data.stock.movements.length, 30100);
  s.validateStock(data.stock, []);
  console.log('OK: 2000 tétel, 30 000 mozgás: JSON oda-vissza + ellenőrzés',
    Math.round(loaded - start), 'ms; 100 gyors fogyasztás', Math.round(changed - loaded), 'ms');
}
