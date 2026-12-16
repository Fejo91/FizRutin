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
  assert.deepEqual([y26.plannedTotal, y25.plannedTotal, y24.plannedTotal], [5001, 10001, 5000]);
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
