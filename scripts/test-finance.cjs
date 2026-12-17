require('./register-ts.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculateYearlyStatistics: stats } = require('../src/finance/statistics');
const {
  calculateMonthlyBillSummary: summary, getTaskOccurrenceDatesInMonth: dates, periodInstallment,
} = require('../src/finance/occurrences');
const { calendarOccurrences, calendarBillTotals } = require('../src/finance/calendar');
const { toggleTaskPaidOccurrence: toggle, normalizeTask, getAnnualCalendarOccurrenceYear } = require('./load-app-logic.cjs')([
  'toggleTaskPaidOccurrence', 'normalizeTask', 'getAnnualCalendarOccurrenceYear',
]);

const today = new Date(2026, 11, 4);
const task = { id: 'm', title: 'Teszt', amount: 12000, dueYear: 2026, dueMonth: 0, dueDay: 1, paid: false };
const yearly = (tasks, basis = 'dueDate', date = today) => stats(tasks, [], [], basis, date);
const sum = values => values.reduce((a, b) => a + b, 0);

for (const [recurrence, total, step] of [
  ['éves', 12000, 12], ['féléves', 24000, 6], ['negyedéves', 48000, 3], ['havi', 144000, 1],
]) {
  test('2026 – ' + recurrence + ' terv rendezés előtt és után: ' + total + ' Ft', () => {
    const bill = { ...task, recurrence };
    const [before] = yearly([bill]);
    const paid = toggle(bill, 2026, 0, 8000);
    const [after] = yearly([paid]);
    assert.equal(before.plannedTotal, total);
    assert.deepEqual(before.plannedMonths, Array.from({length: 12}, (_, month) => month % step ? 0 : 12000));
    assert.deepEqual(after.plannedMonths, before.plannedMonths);
    assert.equal(after.paidTotal, 8000);
    for (const period of ['Months', 'Quarters', 'Halves']) {
      assert.equal(sum(after['planned' + period]), total);
      assert.equal(sum(after['paid' + period]), 8000);
    }
    assert.deepEqual(yearly([toggle(paid, 2026, 0)]), [before]);
  });
}

test('29–31. nap: havonta egyszer, szökőévi február és törlés a rövid napkulcson', () => {
  for (const dueDay of [29, 30, 31]) {
    const monthly = { ...task, dueDay, recurrence: 'havi' };
    const [before] = yearly([monthly]);
    assert.deepEqual(before.plannedMonths, Array(12).fill(12000));
    const paid = toggle(monthly, 2026, 1, 6500);
    assert.equal(paid.paidByOccurrence['2026-02-28'], true);
    assert.equal(yearly([paid])[0].paidMonths[1], 6500);
    const [deleted] = yearly([{ ...paid, deletedOccurrences: {'2026-02-28': true} }]);
    assert.equal(deleted.plannedMonths[1], 0);
    assert.equal(deleted.plannedMonths[2], 12000);
    assert.equal(deleted.paidTotal, 0);
    assert.equal(dates(monthly, 2028, 1)[0].getDate(), 29);
    const leap = toggle(monthly, 2028, 1, 5000);
    assert.equal(yearly([leap], 'dueDate', new Date(2028, 2, 1))[0].paidMonths[1], 5000);
  }
});

test('Évváltás, előre rendezés, korábbi éves adatok és részfizetés', () => {
  const bill = { ...task, dueYear: 2025, dueMonth: 10, dueDay: 30, recurrence: 'negyedéves',
    paidByOccurrence: {'2026-02-28': true}, paidAmounts: {'2026-02-28': 4500},
    paidAtByOccurrence: {'2026-02-28': '2025-12-30T12:15:00Z'} };
  const [current, previous] = yearly([bill]);
  assert.equal(current.paidMonths[1], 4500);
  assert.equal(previous.paidTotal, 0);
  assert.equal(previous.plannedTotal, 12000);
  assert.equal(current.plannedTotal, 48000);
  const old = normalizeTask({ ...task, dueMonth: 8, recurrence: 'éves',
    paidByMonth: {'2026-01': true}, paidAmounts: {'2026-01': 6300} });
  const [year] = yearly([old]);
  assert.equal(year.paidTotal, 6300);
  assert.equal(year.paidMonths[8], 6300);
  assert.equal(year.plannedTotal, 12000);
});

test('Napi, heti, egyszeri, határnap, emlékeztető, árva és törölt előfordulások', () => {
  const weekly = { ...task, recurrence: 'heti', dueMonth: 2, dueDay: 25, endDueMonth: 3, endDueDay: 8,
    deletedOccurrences: {'2026-04-01': true}, paidByOccurrence: {'2026-04-08': true} };
  const daily = { ...task, recurrence: 'napi', dueMonth: 9, dueDay: 24, endDueMonth: 9, endDueDay: 26,
    paidByOccurrence: {'2026-10-25': true}, paidAmounts: {'2026-10-25': 0} };
  const [year] = yearly([weekly, { ...daily, id: 'd' }, { ...task, id: 'o' },
    { ...task, id: 'r', itemType: 'reminder' }, { ...task, id: 's', parentTaskId: 'hiányzó' }]);
  assert.equal(year.paidTotal, 12000);
  assert.equal(year.plannedMonths[2], 12000);
  assert.equal(year.plannedMonths[3], 12000);
  assert.equal(year.plannedMonths[9], 36000);
  assert.equal(year.plannedTotal, 72000);
  assert.equal(yearly([{...task, recurrence: 'havi', dueDay: 31, endDueMonth: 1, endDueDay: 20}])[0].plannedTotal, 12000);
});

test('Időszakos gyermek: részleges záróhónap, saját összegek, maradék, törlés', () => {
  const parent = { ...task, recurrence: 'havi', paidByMonth: {'2026-02': true}, paidAmounts: {'2026-02': 9500} };
  const child = { ...task, id: 'period-child', parentTaskId: task.id, dueDay: 15, endDueMonth: 2, endDueDay: 10,
    amount: 10000, monthlyAmount: 3333, paidByMonth: {'2026-01': true, '2026-02': true, '2026-03': true} };
  const parts = [0, 1, 2].map(i => periodInstallment(10000, 3, i));
  assert.equal(sum(parts), 10000);
  const [whole] = yearly([parent, child]);
  assert.deepEqual(whole.plannedMonths.slice(0, 3), parts);
  assert.deepEqual(whole.paidMonths.slice(0, 3), parts);
  assert.equal(whole.plannedTotal, 9 * 12000 + 10000);
  assert.equal(summary([parent, child], 2026, 2).paid, parts[2]);
  const [changed] = yearly([parent, { ...child, paidAmounts: {'2026-02-15': 2345}, deletedOccurrences: {'2026-03-15': true} }]);
  assert.equal(changed.paidMonths[1], 2345);
  assert.equal(changed.plannedMonths[2], 12000);
  assert.equal(changed.paidMonths[2], 0);
});

test('Lefedettség: óraátállítás, évváltás, ismétlődő időszakok és kerekítés', () => {
  const period = { ...task, amount: 6100, dueMonth: 4, coverageType: 'period', allocationMode: 'proratedByDays',
    coverageStartDate: '2026-03-01', coverageEndDate: '2026-04-30' };
  const [month] = yearly([period], 'coveragePeriod');
  assert.deepEqual(month.plannedMonths.slice(2, 5), [3100, 3000, 0]);
  assert.equal(yearly([period])[0].plannedMonths[4], 6100);
  const annual = { ...period, dueYear: 2025, recurrence: 'éves', amount: 10001, allocationMode: 'equalMonthlySplit',
    coverageStartDate: '2024-12-01', coverageEndDate: '2025-01-31' };
  const [y26, y25, y24] = yearly([toggle(annual, 2026, 4, 6000)], 'coveragePeriod');
  // A 2027-es díj 2026. decemberre jutó 5000 Ft-ja is az aktuális év része.
  assert.deepEqual([y26.plannedTotal, y25.plannedTotal, y24.plannedTotal], [10001, 10001, 5000]);
  assert.equal(y26.plannedMonths[11], 5000);
  const ended = { ...annual, endDueYear: 2026, endDueMonth: 11 };
  assert.deepEqual(yearly([ended], 'coveragePeriod').map(y => y.plannedTotal), [5001, 10001, 5000]);
  assert.deepEqual([y26.paidTotal, y25.paidTotal, y24.paidTotal], [3000, 3000, 0]);
});

test('A nyugta és a lista közös csoportazonosítóval egyszer, önálló tételként külön számít', () => {
  const expense = { amount: 900, purchasedAt: '2026-02-28', shoppingPurchaseGroupId: 'r' };
  const item = { completed: true, amount: 900, purchasedOn: '2026-02-28', purchaseGroupId: 'r' };
  const [year] = stats([], [expense], [item, { ...item, purchaseGroupId: 'u' }, { ...item, completed: false }], 'dueDate', today);
  assert.equal(year.paidTotal, 1800);
  assert.equal(year.recordedExpenseTotal, 900);
  assert.equal(year.shoppingTotal, 900);
  assert.equal(year.plannedTotal, 0);
});

const cards = (bill, year, month, children) =>
  calendarOccurrences(bill, year, month, today, getAnnualCalendarOccurrenceYear, children);

test('Naptár – elmaradás másik évben: az eredeti kulcsot rendezi/törli, nem kétszerez', () => {
  for (const recurrence of ['negyedéves', 'féléves']) {
    const bill = { ...task, dueDay: 31, dueMonth: 10, dueYear: 2025, recurrence, paymentType: 'rezsi' };
    const [preview] = cards(bill, 2026, 0);
    assert.equal(preview.isPreview, true);
    assert.equal(preview.occurrenceKey, '2025-11-30');
    assert.equal(preview.dueDay, 30);
    assert.equal(calendarBillTotals([preview]).total, 0);
    const settled = toggle(bill, preview.occurrenceYear, preview.occurrenceMonth, 8000);
    assert.deepEqual(cards(settled, 2026, 0), []);
    const [original] = cards(settled, 2025, 10);
    assert.equal(original.paid, true);
    assert.equal(calendarBillTotals([original]).utilities, 8000);
    assert.deepEqual(cards({ ...bill, deletedOccurrences: {[preview.occurrenceKey]: true} }, 2026, 0), []);
  }
});

test('Naptár – előre megjelenő éves és a február végére eső havi díj', () => {
  const annual = { ...task, dueYear: 2027, dueDay: 1, recurrence: 'éves', reappearanceMode: 'daysBeforeDue',
    predictiveWindowDays: 10 };
  const [preview] = cards(annual, 2026, 11);
  assert.equal(preview.occurrenceKey, '2027-01-01');
  assert.equal(calendarBillTotals([preview]).total, 0);
  const monthly = { ...task, dueDay: 31, recurrence: 'havi' };
  const [february] = cards(monthly, 2026, 1);
  assert.equal(february.occurrenceKey, '2026-02-28');
  assert.equal(february.dueDay, 28);
  assert.equal(calendarBillTotals([february]).total, 12000);
  assert.equal(cards(monthly, 2026, 2)[0].dueDay, 31);
  assert.deepEqual(cards({ ...monthly, endDueMonth: 1, endDueDay: 27 }, 2026, 1), []);
});

test('Naptár – valódi időszakos gyermek és napi előfordulások külön kulcsokkal', () => {
  const monthly = { ...task, recurrence: 'havi' };
  const child = { ...task, id: 'm-test-child', parentTaskId: 'm', dueDay: 31, endDueMonth: 1,
    endDueDay: 12, amount: 14000, monthlyAmount: 7000, paidByMonth: {'2026-02': true} };
  assert.deepEqual(cards(monthly, 2026, 1, [child]), []);
  const [part] = cards(child, 2026, 1);
  assert.equal(part.id, 'm-test-child');
  assert.equal(part.displayAmount, 7000);
  assert.equal(part.occurrenceKey, '2026-02-28');
  const removed = { ...child, deletedOccurrences: {[part.occurrenceKey]: true} };
  assert.equal(cards(monthly, 2026, 1, [removed]).length, 1);
  const daily = { ...task, recurrence: 'napi', dueDay: 29, endDueMonth: 0, endDueDay: 31 };
  const rows = cards(daily, 2026, 0);
  assert.deepEqual(rows.map(row => row.occurrenceKey), ['2026-01-29','2026-01-30','2026-01-31']);
  assert.ok(rows.every(row => row.id === daily.id));
  const settled = toggle(daily, 2026, 0, 0, rows[1].occurrenceKey);
  assert.deepEqual(cards(settled, 2026, 0).map(row => row.paid), [false, true, false]);
  assert.equal(calendarBillTotals(cards(settled, 2026, 0)).total, 24000);
});

const { buildTaskEntries, getTaskActivitySnapshot, getOccurrenceRevealDate, isAnnualTaskPaidForYear,
  isTaskVisibleInActiveList } = require('../src/finance/taskActivity');
const { initializePayment, getNextOccurrenceDate } = require('../src/finance/occurrences');
const { taskNotices } = require('../src/notifications/taskNotices');
const { buildPaymentSummary } = require('../src/notifications/paymentSummary');
const rules = {getOccurrenceRevealDate, isAnnualTaskPaidForYear, formatAmount:n => n+' Ft'};
const alerts = rows => taskNotices(rows, rules, '2027-01-01', key=>Date.parse(key)).jobs;
const day = new Date(2027,2,31);
const bounded = {...task,dueYear:2027,dueDay:10,endDueMonth:2,endDueYear:2027,endDueDay:31};
const utility = {...bounded,recurrence:'havi',paymentType:'rezsi',amount:30000,monthlyAmount:10000};
const initiallyPaid = row => normalizeTask(initializePayment(row,true,'2027-01-01T10:00:00Z',2027));

const {effectiveTaskKind,deletionPlan,recordedPayments,removePlanned}=require('../src/finance/taskEdit');
const {preparePeriod,periodDraft}=require('../src/finance/billingPeriods');
const {normalizeImportedTask}=require('./load-app-logic.cjs')(['normalizeImportedTask']);
const root={...task,recurrence:'havi',paymentType:'rezsi',dueYear:2027,dueDay:10};
const stamp='2027-01-12T10:00:00Z';
const createPeriod=(periods,start,end,id='period',editing,amount='30000')=>
  preparePeriod(root,periods,{start,end,amount},editing,id,stamp,2027);

test('Január 10-től következő január 9-ig – egyszeri biztosítás nem tűnik el és nem ismétlődik',()=>{
  const row={...bounded,endDueYear:2028,endDueMonth:0,endDueDay:9};
  assert.deepEqual(buildTaskEntries([row],day).map(c=>c.occurrenceKey),['2027-01-10']);
  const calendar=Array.from({length:24},(_,i)=>cards(row,2027+Math.floor(i/12),i%12)).flat();
  assert.deepEqual(calendar.map(t=>t.occurrenceKey),['2027-01-10']);
  assert.deepEqual(yearly([row],'dueDate',new Date(2028,11,31)).map(y=>y.plannedTotal),[12000]);
  assert.equal(summary([row],2027,0).remaining,12000);
  assert.deepEqual(alerts([row]).map(j=>j.notice.identifier.slice(-10)),['2027-01-03','2027-01-10']);
  assert.deepEqual(alerts([initiallyPaid(row)]),[]);
  assert.deepEqual(dates({...row,recurrence:'éves'},2028,0),[]);
  assert.deepEqual(dates({...row,endDueYear:2027},2027,0),[]);
});

test('Kiadás → rezsi → emlékeztető → heti: ugyanaz a szabály érvényes a kijelzéshez és mentéshez',()=>{
  assert.equal(effectiveTaskKind('payment','rezsi','heti').recurrence,'havi');
  const kind=effectiveTaskKind('reminder','rezsi','heti');
  assert.deepEqual(kind,{itemType:'reminder',paymentType:undefined,recurrence:'heti'});
  const row=normalizeImportedTask({...bounded,...kind,amount:undefined});
  assert.deepEqual(dates(row,2027,0).map(d=>d.getDate()),[10,17,24,31]);
  assert.deepEqual(cards(row,2027,0).map(t=>t.dueDay),[10,17,24,31]);
  assert.deepEqual(yearly([row],'dueDate',day),[]);
  assert.deepEqual(effectiveTaskKind('payment','rezsi','havi',row),kind);
  assert.equal(effectiveTaskKind('reminder','rezsi',undefined).recurrence,undefined);
});

test('Gyermekidőszak: dupla, részleges, évhatáros átfedés kizárása mentéskor, eltérő szülő engedve',()=>{
  const first=createPeriod([],'2027-01-10','2027-03-03').period;
  assert.equal(yearly([root,first],'dueDate',day)[0].paidTotal,30000);
  const other={...first,parentTaskId:'other'};
  for (const [a,b] of [['2027-01-10','2027-03-03'],['2027-03-18','2027-04-04'],
    ['2027-02',''],['2026-12-01','2027-04-30']]) {
    const result=createPeriod([first],a,b,'second');
    assert.equal(result.conflict,first);
    assert.equal(result.period,undefined);
  }
  assert.ok(createPeriod([other],'2027-01','2027-02','another').period);
  assert.ok(createPeriod([first],'2027-04','2027-05','another').period);
  assert.ok(createPeriod([first],'2027-04','2027-05',first.id).error);
  const paid=toggle(root,2027,0,8000);
  assert.equal(preparePeriod(paid,[],{start:'2027-01',end:'',amount:''},undefined,'q',stamp,2027).conflict,paid);
  const removed={...first,deletedOccurrences:{'2027-02-10':true}};
  assert.ok(createPeriod([removed],'2027-02','','new').period);
  assert.ok(createPeriod([],'2027-02-29','','x').error);
  assert.ok(createPeriod([],'2027-03-02','2027-03-01','x').error);
});

test('Időszak javítása: önmaga nem akadály, másik időszak igen, eredeti fizetési idő és egyező összeg',()=>{
  const first=createPeriod([],'2027-11-15','2028-01-10').period;
  const second=createPeriod([first],'2028-02-01','2028-03-01','other').period;
  const all=[first,second];
  assert.equal(createPeriod(all,'2027-12','2028-02','period',first).conflict,second);
  assert.equal(createPeriod(all,'2028-01','2028-03','other',second).conflict,first);
  const result=preparePeriod(root,all,{start:'2027-12-31',end:'2028-01-23',amount:'21555'},first,
    'unused','2028-04-20T08:30:00Z',2028);
  assert.equal(result.redistributed,true);
  const fixed=normalizeImportedTask(JSON.parse(JSON.stringify(result.period)));
  assert.deepEqual(periodDraft(fixed,2026),{start:'2027-12-31',end:'2028-01-23',amount:'21555'});
  assert.equal(fixed.id,first.id);
  assert.deepEqual(Object.values(fixed.paidAtByOccurrence),[stamp,stamp]);
  assert.equal(sum(Object.values(fixed.paidAmounts)),21555);
  assert.equal(recordedPayments(first),3);
  assert.equal(recordedPayments(fixed),2);
  const partial=toggle(first,2027,11);
  const changed=preparePeriod(root,[partial],{...periodDraft(partial,2027),amount:'90000'},partial,'unused',stamp,2027);
  assert.equal(changed.redistributed,false);
  assert.deepEqual(changed.period.paidAmounts,partial.paidAmounts);
  assert.equal(recordedPayments(changed.period),2);
  assert.ok(createPeriod([partial],'2027-12-31','2028-01-10','unused',partial).error);
});

test('Törlés előtt külön cél, érintett tételek száma, havi kulcsok deduplikálása, visszavonáshoz érintetlen eredeti lista',()=>{
  const first=createPeriod([],'2027-01-10','2027-03-03').period;
  const second=createPeriod([first],'2027-04','2027-05','other').period;
  const paid=toggle(root,2027,6,12345);
  const independent={...task,id:'alone'};
  const tasks=[paid,first,second,independent];
  const before=JSON.stringify(tasks);
  const series=deletionPlan(tasks,{kind:'series',task:first});
  assert.equal(series.title,'Teljes sorozat törlése?');
  assert.match(series.message,/2 kapcsolódó időszak · 6 rögzített befizetés/);
  assert.deepEqual(removePlanned(tasks,series),[independent]);
  assert.equal(deletionPlan(tasks,{kind:'period',task:paid}),undefined);
  const one=deletionPlan(tasks,{kind:'period',task:first});
  assert.match(one.message,/1 kapcsolódó időszak · 3 rögzített befizetés/);
  assert.deepEqual(removePlanned(tasks,one),[paid,second,independent]);
  const occurrence=deletionPlan(tasks,{kind:'occurrence',task:first,key:'2027-02-10'});
  const remaining=removePlanned(tasks,occurrence);
  assert.equal(remaining.length,4);
  assert.equal(recordedPayments(remaining[1]),2);
  assert.equal(summary(remaining,2027,1).remaining,12000);
  assert.equal(summary(remaining,2027,2).paid,10000);
  assert.equal(JSON.stringify(tasks),before);
  assert.equal(recordedPayments(normalizeTask({...root,recurrence:'éves',paidByMonth:{'2027-04':true}})),1);
  assert.equal(recordedPayments({...root,recurrence:'heti',paidByOccurrence:{'2027-01-10':true,'2027-01-17':true}}),2);
  assert.match(deletionPlan([independent],{kind:'series',task:independent}).title,/^Tétel törlése/);
});

test('Heti sorozat egyetlen alkalmának törlésekor a régi havi rendezés többi alkalma megmarad',()=>{
  const weekly={...root,recurrence:'heti',paidByMonth:{'2027-01':true},paidAmounts:{'2027-01':500}};
  const plan=key=>deletionPlan([weekly],{kind:'occurrence',task:weekly,key});
  assert.equal(plan(''),undefined);
  assert.equal(plan('2027-01-11'),undefined);
  assert.equal(recordedPayments(weekly),4);
  const [remaining]=removePlanned([weekly],plan('2027-01-17'));
  assert.equal(recordedPayments(remaining),3);
  assert.equal(summary([remaining],2027,0).paid,1500);
});

test('Egyszeri díj és emlékeztető – a záróhatár nem indít havi sorozatot', () => {
  const [year] = yearly([bounded],'dueDate',day);
  assert.equal(year.plannedTotal,12000);
  assert.equal(summary([bounded],2027,1).planned,0);
  for (const row of [bounded,{...bounded,itemType:'reminder'}]) {
    assert.equal(cards(row,2027,0).length,1);
    assert.deepEqual(cards(row,2027,1),[]);
    assert.deepEqual(cards(row,2027,2),[]);
    assert.deepEqual(alerts([row]).map(j=>j.notice.identifier.slice(-10)),['2027-01-03','2027-01-10']);
    const [card] = buildTaskEntries([row],day);
    assert.equal(card.occurrenceKey,'2027-01-10');
    assert.equal(card.activityStatus,'late');
    const paid = toggle(row,2027,0);
    assert.equal(buildTaskEntries([paid],day)[0].activityStatus,'settled');
    assert.deepEqual(alerts([paid]),[]);
  }
  assert.equal(yearly([{...bounded,endDueDay:1}],'dueDate',day)[0].plannedTotal,12000);
  const old = {...task,dueYear:undefined};
  assert.equal(yearly([old])[0].year,2026);
  assert.equal(buildTaskEntries([old],today)[0].activityStatus,'late');
  assert.equal(cards(old,2026,0).length,1);
  const recurring = {...bounded,recurrence:'havi'};
  assert.equal(yearly([initiallyPaid(recurring)],'dueDate',day)[0].paidTotal,12000);
  assert.equal(yearly([initiallyPaid(recurring)],'dueDate',day)[0].plannedTotal,36000);
  assert.equal(alerts([initiallyPaid(recurring)]).length,4);
});

test('Teljes rezsi felvétele – 30 000 Ft, maradékos összeg, töredék hónap és visszavonás', () => {
  for (const amount of [30000,30001,30002,1]) {
    const bill = initiallyPaid({...utility,amount,monthlyAmount:Math.round(amount/3)});
    const [year] = yearly([bill],'dueDate',day);
    assert.equal(year.plannedTotal,amount);
    assert.equal(year.paidTotal,amount);
    assert.deepEqual(year.paidMonths.slice(0,3),[0,1,2].map(i=>periodInstallment(amount,3,i)));
    assert.equal(summary([bill],2027,1).remaining,0);
    assert.equal(cards(bill,2027,1)[0].paid,true);
    assert.equal(buildTaskEntries([bill],day)[0].activityStatus,'settled');
    assert.deepEqual(alerts([bill]),[]);
    const undone = toggle(bill,2027,1);
    assert.equal(buildTaskEntries([undone],day)[0].occurrenceKey,'2027-02-10');
    assert.equal(yearly([undone],'dueDate',day)[0].paidTotal,amount-year.paidMonths[1]);
    assert.deepEqual(alerts([undone]).map(j=>j.notice.identifier.slice(-10)), ['2027-02-01','2027-02-10']);
  }
  const partial = initiallyPaid({...utility,dueDay:31,endDueDay:3});
  assert.deepEqual(Object.keys(partial.paidAmounts),['2027-01-31','2027-02-28','2027-03-31']);
  assert.equal(buildTaskEntries([partial],day)[0].occurrenceKey,'2027-03-31');
  const actual = {...utility,paidByMonth:{'2027-01':true},paidAmounts:{'2027-01-10':12500}};
  assert.equal(yearly([normalizeTask(actual)],'dueDate',day)[0].paidTotal,12500);
});

test('Lefedettség – következő év, előrefizetés, későbbi és napos ciklusok', () => {
  const next = {...task,dueYear:2027,dueDay:10,coverageType:'period',coverageStartDate:'2026-12-01',
    coverageEndDate:'2026-12-31',allocationMode:'equalMonthlySplit'};
  for (const row of [next, initiallyPaid(next)]) {
    assert.deepEqual(yearly([row]),[]);
    const [yr] = yearly([row],'coveragePeriod');
    assert.equal(yr.year,2026);
    assert.equal(yr.plannedMonths[11],12000);
    assert.equal(yr.paidMonths[11],row.paid?12000:0);
  }
  const later = {...next,dueYear:2029,coverageStartDate:'2026-12-22',coverageEndDate:'2027-01-11',
    allocationMode:'proratedByDays'};
  assert.equal(yearly([later],'coveragePeriod')[0].plannedTotal,Math.round(12000*10/21));
  const month = {...next,recurrence:'havi',coverageStartDate:'2026-11-01',coverageEndDate:'2026-11-30'};
  assert.equal(yearly([month],'coveragePeriod')[0].plannedTotal,24000);
  const daily = {...next,recurrence:'napi',coverageStartDate:'2026-12-30',coverageEndDate:'2026-12-30'};
  assert.equal(yearly([daily],'coveragePeriod')[0].plannedTotal,24000);
  assert.equal(yearly([{...daily,recurrence:'heti'}],'coveragePeriod')[0].plannedTotal,12000);
  assert.deepEqual(yearly([{...next,deletedOccurrences:{'2027-01-10':true}}],'coveragePeriod'),[]);
  assert.deepEqual(yearly([{...next,allocationMode:'dueDateOnly'}],'coveragePeriod'),[]);
});

test('Kártya és mindkét értesítés – gyermek saját kulcsa, pontos kerekítés, átfedés', () => {
  const parent = {...utility,monthlyAmount:undefined,amount:20000,dueDay:15};
  const child = initiallyPaid({...utility,parentTaskId:parent.id,id:'c',recurrence:undefined,amount:30001});
  const unpaid = toggle(child,2027,1);
  const entries = buildTaskEntries([parent,unpaid],day);
  assert.equal(entries.length,1);
  assert.equal(entries[0].occurrenceKey,'2027-02-10');
  assert.equal(entries[0].settlementTask.id,'c');
  assert.equal(entries[0].settlementAmount,10001);
  assert.equal(buildPaymentSummary(entries,rules.formatAmount).knownAmount,10001);
  assert.equal(alerts([parent,unpaid]).length,2);
  assert.ok(alerts([parent,unpaid]).every(job=>job.notice.body.includes('10001 Ft')));
  const conflicts = buildTaskEntries([parent,unpaid,{...child,id:'other'}],day);
  assert.equal(conflicts[0].settlementConflict,true);
  assert.equal(conflicts[0].settlementAmount,undefined);
  assert.equal(buildPaymentSummary(conflicts,rules.formatAmount).unknownAmountCount,1);
  assert.equal(buildTaskEntries([parent,child],day)[0].settlementIsPaid,true);
  assert.equal(buildTaskEntries([parent],day)[0].settlementAmount,20000);
});

test('Teendők – több mint 5000 napi/heti teljesítés, törlés és évhatár', () => {
  for (const [recurrence,step] of [['napi',1],['heti',7]]) {
    const start = Date.UTC(1920,0,1);
    const key = i => new Date(start + i*step*86400000).toISOString().slice(0,10);
    const row = {...task,dueYear:1920,recurrence,
      paidByOccurrence:Object.fromEntries(Array.from({length:5003},(_,i)=>[key(i),true])),
      deletedOccurrences:{[key(5003)]:true}};
    row.paidByOccurrence[key(5005)]=true;
    const [old] = buildTaskEntries([row],today);
    assert.equal(old.occurrenceKey,key(5004));
    assert.equal(old.activityStatus,'late');
    assert.equal(isTaskVisibleInActiveList(old.activityStatus),true);
    row.paidByOccurrence[key(50)]=false;
    assert.equal(buildTaskEntries([row],today)[0].occurrenceKey,key(50));
  }
  for (const recurrence of ['napi','heti','havi','éves']) {
    const last = {...task,recurrence,dueYear:9999,dueMonth:11,dueDay:31,paidByMonth:{'9999-12':true}};
    const end = new Date(9999,11,31);
    assert.equal(getNextOccurrenceDate(last,end),null);
    assert.equal(getTaskActivitySnapshot(last,end).activityStatus,'settled');
    assert.equal(dates(last,10000,0).length,0);
  }
});
