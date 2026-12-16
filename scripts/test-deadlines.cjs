require('./register-ts.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  emptyDeadlines, newDeadline, saveDeadline, removeDeadline, saveRenewal, daysLeft, deadlineLabel, matchesDeadline,
  saveDeadlineCategory, deleteDeadlineCategory, validateDeadlines, getAssetDates, setAssetDates, setAssetArchived,
} = require('../src/home/deadlines.ts');

function fixture() {
  const d = newDeadline('Határidő teszt', '2028-02-29');
  const state = saveDeadline(emptyDeadlines(), d);
  const book = {state, expenses: []};
  const renewal = {
    id: 'renewal-test', previousDue: d.due, renewedOn: '2028-02-01', start: '2028-02-01',
    due: '2029-03-01', cost: 13000, booked: true,
  };
  return {d, state, book, renewal};
}

test('01, 02, 03 – új okmány, alapidőpontok és egyedi lejárati dátum', () => {
  const {d, state} = fixture();
  assert.equal(state.deadlines.length, 1);
  assert.deepEqual(d.offsets, [90, 30, 7, 1, 0]);
  assert.equal(d.time, '09:00');
  const updated = saveDeadline(state, {...d, due: '2027-03-01', offsets: [1, 35, 40], time: '21:43', discreet: true});
  assert.equal(updated.deadlines.length, 1);
  assert.equal(updated.deadlines[0].due, '2027-03-01');
  assert.deepEqual(updated.deadlines[0].offsets, [40,35,1]);
  assert.throws(() => saveDeadline(state, {...d, time:'25:00'}));
  assert.throws(() => saveDeadline(state, {...d, offsets:[3,3]}));
  assert.throws(() => saveDeadline(state, {...d, start:'2031-01-01'}));
});

test('04, 24 – megújítás, ismételt mentés és költségjavítás duplikáció nélkül', () => {
  const {d, book, renewal} = fixture();
  const renewed = saveRenewal(book, d.id, renewal);
  assert.equal(renewed.state.deadlines[0].due, renewal.due);
  assert.equal(renewed.state.deadlines[0].history[0].previousDue, d.due);
  assert.equal(saveRenewal(renewed, d.id, renewal), renewed);
  assert.throws(() => saveRenewal(renewed, d.id, {...renewal, id:'other'}));
  const corrected = saveRenewal(renewed, d.id, {...renewal, cost: 12000}, true);
  assert.equal(corrected.expenses.length, 1);
  assert.equal(corrected.expenses[0].amount, 12000);
  const second = newDeadline('Másik teszt', d.due);
  const collision = {...corrected, state:saveDeadline(corrected.state, second)};
  assert.throws(() => saveRenewal(collision, second.id, renewal));
  assert.equal(collision.expenses[0].amount, 12000);
  const unbooked = saveRenewal(corrected, d.id, {...renewal, booked:false}, true);
  assert.equal(unbooked.expenses.length, 0);
  assert.equal(unbooked.state.deadlines[0].history.length, 1);
  const next = saveRenewal(corrected, d.id, {
    ...renewal, id:'next', previousStart:renewal.start, previousDue:renewal.due, renewedOn:'2029-02-24',
    start:'2029-03-01', due:'2030-03-01',
  });
  const fixed = saveRenewal(next, d.id, {...renewal, due:'2029-02-28'}, true);
  assert.equal(fixed.state.deadlines[0].history[1].previousDue, '2029-02-28');
  assert.equal(fixed.state.deadlines[0].due, '2030-03-01');
  assert.equal(fixed.expenses.length, 2);
  assert.throws(() => saveRenewal(next, d.id, {...renewal, due:'2030-04-04'}, true));
});

test('05 – a törlés után a kapcsolódó költés önálló marad', () => {
  const {d, book, renewal} = fixture();
  const removed = removeDeadline(saveRenewal(book, d.id, renewal), d.id);
  assert.equal(removed.state.deadlines.length, 0);
  assert.equal(removed.expenses[0].renewalId, undefined);
  assert.equal(removed.expenses[0].amount, renewal.cost);
  validateDeadlines(removed.state, removed.expenses, new Set());
});

test('06, 07, 08 – szökőnap, óraátállítás, évváltás és a 90 napos szűrő', () => {
  const {d, state} = fixture();
  assert.throws(() => saveDeadline(state,{...d,due:'2029-02-29'}));
  assert.equal(deadlineLabel(daysLeft(d.due, '2028-03-01')), '1 napja lejárt');
  assert.equal(deadlineLabel(daysLeft(d.due, '2028-02-29')), 'Ma lejár');
  assert.equal(deadlineLabel(daysLeft(d.due, '2028-02-28')), 'Holnap lejár');
  assert.equal(daysLeft('2026-03-30','2026-03-28'), 2);
  assert.equal(daysLeft('2026-10-26','2026-10-24'), 2);
  assert.equal(matchesDeadline(d, 'soon', '2027-12-01'), true);
  assert.equal(matchesDeadline(d, 'soon', '2027-11-30'), false);
  assert.equal(matchesDeadline(d, 'overdue', '2028-03-01'), true);
  assert.equal(matchesDeadline({...d,archived:true}, 'overdue', '2028-03-01'), false);
});

test('Saját kategória átnevezése és biztonságos törlése', () => {
  const {state, d} = fixture();
  const created = saveDeadlineCategory(state, 'Próba');
  const key = created.categories.at(-1).id;
  const linked = saveDeadline(created, {...d, categoryId:key});
  const renamed = saveDeadlineCategory(linked, 'Új név', key);
  assert.equal(renamed.deadlines[0].categoryId, key);
  assert.throws(() => saveDeadlineCategory(renamed, ' új név '));
  assert.throws(() => deleteDeadlineCategory(renamed, 'other'));
  assert.equal(deleteDeadlineCategory(renamed, key).deadlines[0].categoryId, 'other');
});

test('28 – garancia és karbantartás ugyanabból a forrásból mindkét felületen', () => {
  const itemId = 'asset';
  const dates = {itemId, warrantyStart:'2026-02-01'};
  const partial = setAssetDates(emptyDeadlines(), dates, 'Tárgy');
  assert.equal(getAssetDates(partial,itemId).warrantyStart,dates.warrantyStart);
  const linked = setAssetDates(partial, {...dates,warrantyEnd:'2029-02-01',maintenance:'2027-02-01'},'Tárgy');
  const w = linked.deadlines.find(x => x.link === 'warranty');
  const updated = saveDeadline(linked, {...w, due:'2030-01-01'});
  const currentDates = getAssetDates(updated,itemId);
  assert.equal(currentDates.warrantyEnd,'2030-01-01');
  assert.equal(currentDates.maintenance,'2027-02-01');
  const changed = setAssetDates(updated, {...currentDates,warrantyEnd:'2031-01-01'}, 'Tárgy');
  assert.equal(changed.deadlines.length,2);
  assert.equal(changed.deadlines.find(x=>x.id===w.id).due,'2031-01-01');
  const archived = setAssetArchived(changed,itemId,true);
  assert.ok(archived.deadlines.every(x=>x.archived));
  assert.ok(setAssetArchived(archived,itemId,false).deadlines.every(x=>!x.archived));
  assert.throws(() => validateDeadlines(changed,[],new Set()));
  validateDeadlines(changed,[],new Set([itemId]));
  const cleared = setAssetDates(changed,{itemId},'Tárgy');
  assert.ok(cleared.deadlines.every(x=>x.archived && !x.link));
  assert.equal(getAssetDates(cleared,itemId).warrantyEnd,undefined);
});

test('30, 31 – megújítás visszaolvasása és sérült kapcsolat elutasítása', () => {
  const {d, book, renewal} = fixture();
  const saved = saveRenewal(book, d.id, renewal);
  const {state, expenses} = JSON.parse(JSON.stringify(saved));
  assert.equal(validateDeadlines(state, expenses, new Set()),state);
  assert.throws(() => validateDeadlines(state, [], new Set()));
  assert.throws(() => validateDeadlines(state, [...expenses,...expenses], new Set()));
  assert.throws(() => validateDeadlines({...state, deadlines:[...state.deadlines,...state.deadlines]}, expenses, new Set()));
  assert.throws(() => validateDeadlines({...state, deadlines:[{...d, itemId:'bogus'}]}, [], new Set()));
  assert.throws(() => validateDeadlines({...state, deadlines:[{...d, notificationIds:['old']} ]}, [], new Set()));
  assert.throws(() => validateDeadlines({...state, deadlines:[{...d, updatedAt:'2027-02-29T04:14:00Z'}]}, [], new Set()));
});
