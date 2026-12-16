require('./register-ts.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  emptyGarage, validateGarage, saveVehicle, savePlan, saveEntry, removeEntry, serviceDues, kmText,
} = require('../src/garage/model');

const today = '2026-03-31';
const car = { id: 'car', name: 'Tesztjármű', plate: 'ABC-123', km: 85000, asOf: '2026-01-30', archived: false };
const general = { id: 'home', name: 'Szűrőcsere', kind: 'general', archived: false };
const plan = {
  id: 'oil', title: 'Olajcsere', vehicleId: car.id, everyKm: 10000, warnKm: 500, warnDays: 30,
  enabled: true, archived: false,
};
const entry = { id: 'start', title: 'Csere', vehicleId: car.id, planId: plan.id, km: 75000, date: '' };
const calendarPlan = { ...plan, id: 'filter', vehicleId: general.id, everyKm: undefined, everyMonths: 1 };
const generalEntry = { id: 'g1', vehicleId: general.id, title: 'Csere', planId: 'filter', date: '2024-01-31' };
function initial() {
  let g = saveVehicle(emptyGarage(), car, today);
  g = saveVehicle(g, general, today);
  return savePlan(savePlan(g, plan), calendarPlan);
}
const due = (g, id = plan.id, date = today) => serviceDues(g, date).find(d => d.plan.id === id);

test('Napló – tisztán kilométeres előzmény, pontos figyelmeztetési határ és ismétlődés', () => {
  const g = initial();
  assert.equal(kmText(85000), '85 000 km');
  assert.equal(kmText(0), '0 km');
  assert.equal(due(g).status, 'unknown');
  const atLimit = saveEntry(g, entry, today);
  assert.equal(due(atLimit).dueKm, 85000);
  assert.equal(due(atLimit).kmLeft, 0);
  assert.equal(due(atLimit).dueDate, undefined);
  assert.equal(due(atLimit).status, 'due');
  const soon = saveEntry(atLimit, {...entry,id:'second',km:75500}, today);
  assert.equal(due(soon).status, 'soon');
  const ok = saveEntry(soon, {...entry,id:'third',km:75501}, today);
  assert.equal(due(ok).status, 'ok');
  assert.equal(due(saveEntry(ok, {...entry,id:'old',km:74000}, today)).last.id, 'third');
  assert.equal(due(removeEntry(ok, 'third')).last.id, 'second');
  assert.equal(due(soon).last.id, 'second');
  assert.deepEqual(g.entries, []);
});

test('Napló – km VAGY idő, új teljesítés, dátumos óraemelés és törlés', () => {
  const mixed = { ...plan, everyMonths: 12, warnDays: 7 };
  let g = savePlan(initial(), mixed);
  assert.throws(() => saveEntry(g, entry, today), /dátumot/);
  assert.throws(() => saveEntry(g, {...entry, km:undefined, date:'2026-01-01'}, today), /óraállást/);
  g = saveEntry(g, {...entry, date:'2025-03-31', km:79000}, today);
  assert.equal(due(g).kmLeft, 4000);
  assert.equal(due(g).daysLeft, 0);
  assert.equal(due(g).status, 'due');
  assert.equal(due(g, plan.id, '2026-03-24').status, 'soon');
  assert.equal(due(g, plan.id, '2026-03-23').status, 'ok');
  const service = {...entry, id:'later', km:87000, date:'2026-02-20'};
  g = saveEntry(g, service, today);
  assert.equal(due(g).vehicle.km, 87000);
  assert.equal(due(g).vehicle.asOf, service.date);
  assert.equal(due(g).dueKm, 97000);
  assert.equal(due(g).dueDate, '2027-02-20');
  assert.equal(due(g).status, 'ok');
  g = saveVehicle(g, {...car,km:97001,asOf:today},today);
  assert.equal(due(g).kmLeft, -1);
  assert.equal(due(g).status, 'due');
  const previous = due(removeEntry(g, 'later'));
  assert.equal(previous.last.id, 'start');
  assert.equal(previous.vehicle.km, 97001);
  assert.equal(previous.dueDate, '2026-03-31');
});

test('Napló – visszamenőleges bejegyzések, aznapi sorrend, korrekció, hibás jövő', () => {
  const g = initial();
  assert.throws(() => saveVehicle(g, {...car,km:8500}, today));
  assert.equal(due(saveVehicle(g, {...car,km:8500}, today, true)).vehicle.km, 8500);
  assert.throws(() => saveVehicle(g, {...car,asOf:'2026-04-01'}, today));
  assert.throws(() => saveEntry(g, {...entry,date:'2026-04-01',km:86000}, today));
  assert.throws(() => saveEntry(g, {...entry,km:86000}, today));
  assert.throws(() => saveEntry(g, {...entry,date:'2026-01-31'}, today));
  const later = saveEntry(g, {...entry, date:'2025-12-01',km:80000}, today);
  const extended = saveEntry(later, {...entry, id:'old',date:'2025-11-01'}, today);
  assert.throws(() => saveVehicle(extended, {...car,km:79999}, today, true));
  assert.throws(() => saveEntry(extended, {...entry,id:'late',date:'2025-10-01',km:76000},today));
  assert.throws(() => saveEntry(extended, {...entry,id:'old',date:'2025-12-31'},today));
  const same = saveEntry(extended, {...entry,id:'x',date:'2025-12-01',km:80500},today);
  assert.equal(due(same).last.id,'x');
  assert.equal(due(same).vehicle.km,85000);
  assert.throws(() => savePlan(same, {...plan, vehicleId: general.id, everyKm:undefined, everyMonths:2}));
  assert.throws(() => saveEntry(same, {...generalEntry,id:'x'},today));
  assert.throws(() => removeEntry(g, 'missing'));
});

test('Napló – általános esemény, hónapvége, szökőév, évforduló és óraátállítás', () => {
  const base = initial();
  const g = saveEntry(base, generalEntry, today);
  assert.equal(due(g,'filter').dueDate,'2024-02-29');
  assert.equal(due(g,'filter').dueKm,undefined);
  assert.equal(due(savePlan(g, {...calendarPlan,everyMonths:13}), 'filter').dueDate, '2025-02-28');
  const leap = saveEntry(g, {...generalEntry,date:'2024-02-29'},today);
  assert.equal(due(savePlan(leap, {...calendarPlan,everyMonths:12}), 'filter').dueDate,'2025-02-28');
  const dst = saveEntry(g, {...generalEntry,date:'2026-02-01'},today);
  assert.equal(due(dst,'filter').daysLeft,-30);
  assert.throws(() => saveEntry(base, {...generalEntry,km:25}, today));
  assert.throws(() => saveEntry(base, {...generalEntry,date:''}, today));
  assert.throws(() => savePlan(base, {...calendarPlan,everyKm:100}));
  assert.throws(() => savePlan(base, {...calendarPlan,everyMonths:undefined}));
  assert.throws(() => saveVehicle(base, {...general,km:100},today));
  assert.throws(() => saveVehicle(base, {...general,kind:'vehicle',km:100,asOf:today},today));
});

test('Napló – egyszeri távoli tervek, első alkalom után csak az ismétlődés marad', () => {
  const once = {...calendarPlan,everyMonths:undefined, firstDue:'9999-12-31'};
  const g = savePlan(initial(),once);
  assert.equal(due(g, 'filter').dueDate,'9999-12-31');
  assert.equal(due(g,'filter').status,'ok');
  const complete = saveEntry(g, generalEntry,today);
  assert.equal(due(complete,'filter'),undefined);
  assert.throws(() => saveEntry(complete,{...generalEntry,id:'g2'},today), /Egyszeri/);
  assert.equal(due(removeEntry(complete,generalEntry.id),'filter').dueDate,'9999-12-31');
  const restart = savePlan(complete,{...once,everyMonths:6});
  assert.equal(due(restart,'filter').dueDate,'2024-07-31');
  const onceKm = savePlan(g,{...plan,firstKm:85200,everyKm:undefined});
  assert.equal(due(onceKm).status,'soon');
  assert.equal(due(saveEntry(onceKm, entry, today)),undefined);
  const mixed = savePlan(g, {...plan,firstKm:86000,firstDue:'2026-04-01'});
  assert.equal(due(mixed).daysLeft,1);
  assert.equal(due(mixed).status,'soon');
  const done = saveEntry(mixed,{...entry,date:'2026-01-30',km:85000},today);
  assert.equal(due(done).dueKm,95000);
  assert.equal(due(done).dueDate,undefined);
  assert.throws(() => savePlan(g,{...once,firstDue:'1900-02-29'}));
  assert.throws(() => savePlan(g,{...once,firstDue:'10000-01-01'}));
  assert.throws(() => saveEntry(initial(), {...generalEntry,date:'9999-12-01'}, '9999-12-31'));
});

test('Napló – archiválás, kikapcsolt értesítés, egyszeri költség és könyvelhetőség', () => {
  const g = saveEntry(initial(), {...generalEntry,cost:1200,booked:true},today);
  assert.equal(due(savePlan(g,{...calendarPlan,enabled:false}),'filter').last.cost,1200);
  const archived = savePlan(g,{...calendarPlan,archived:true});
  assert.equal(due(archived,'filter'),undefined);
  assert.throws(() => saveEntry(archived,{...generalEntry,id:'late'},today));
  assert.equal(saveEntry(archived,{...generalEntry,note:'javítva'},today).entries[0].note,'javítva');
  const hidden = saveVehicle(g, {...general,archived:true}, today);
  assert.equal(due(hidden,'filter'),undefined);
  assert.equal(due(saveVehicle(hidden,general,today),'filter').last.id,generalEntry.id);
  assert.throws(() => saveEntry(g,{...entry,booked:true,cost:500},today));
  assert.throws(() => saveEntry(g,{...generalEntry,booked:true,cost:0},today));
  assert.throws(() => saveEntry(g,{...generalEntry,booked:'igen',cost:500},today));
  assert.throws(() => saveEntry(g,{...generalEntry,cost:-3},today));
});

test('Napló – mentés körút, sérült import: forma, azonosító, kapcsolatok, időrend', () => {
  const g = saveEntry(initial(),{...entry,date:'2025-12-01'},today);
  const copy = () => JSON.parse(JSON.stringify(g));
  assert.deepEqual(validateGarage(copy(),today),copy());
  for (const damage of [
    x => delete x.plans, x => x.entries.push(null), x => x.vehicles.push({...car,id:'b',plate:'aBc 123'}),
    x => x.plans.push(x.plans[0]), x => x.entries.push(x.entries[0]), x => x.vehicles[0].id = 'bad id',
    x => x.entries[0].planId = 'filter', x => x.entries[0].vehicleId = 'missing',
    x => x.entries[0].date = '2025-02-29', x => x.entries[0].km = 99999,
    x => x.entries[0].km = 3.2, x => x.entries[0].note = 'a'.repeat(2001),
    x => x.entries[0].date = '2026-02-01', x => x.plans[0].warnDays = -1,
    x => x.plans[1].everyKm = 0, x => x.plans[0].discreet = 1, x => x.plans[0].firstKm = 7,
    x => x.entries.push({...entry,id:'other',km:81000,date:'2025-11-01'}),
  ]) {
    const bad = copy();
    damage(bad);
    assert.throws(() => validateGarage(bad,today),undefined,String(damage));
  }
});
