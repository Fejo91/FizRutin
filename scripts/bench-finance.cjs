// Helyi, szintetikus Node-mérés. A referencia pontosan az első fejlesztési kör előtti commit.
// Nem fut az npm test részeként, mert a Git előzményeit is igényli.
require('./register-ts.cjs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const ts = require('typescript');
const { calculateYearlyStatistics } = require('../src/finance/statistics');

function reference() {
  const blob = '6e7adac8e993772fef75de749ba3fd4faa97b307:App.tsx';
  const file = execFileSync('git', ['show', blob], {encoding: 'utf8'}).replace(/\r/g, '');
  const source = ts.createSourceFile('App.tsx', file, ts.ScriptTarget.Latest, true);
  const helpers = source.statements.filter(node =>
    ts.isFunctionDeclaration(node) && !['App', 'RootApp'].includes(node.name?.text)
  ).map(node => node.getText()).join('\n');
  const body = file.split('const yearlyData = useMemo(() => {')[1].split('}, [\n              tasks,')[0];
  const code = ts.transpileModule(helpers + '\n' + body, {
    fileName: 'App.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return new Function('tasks', 'expenses', 'shoppingItems', 'statisticsBasis', 'today',
    'taskById', 'validTaskIds', 'linkedExpenseByShoppingPurchaseGroupId', code);
}

const baseline = reference();
const today = new Date(2026, 11, 1);
const tasks = Array.from({length: 100}, (_, i) => ({
  id: 'm' + i, title: 'Teszt', amount: 12000, dueYear: 2024, dueMonth: 0, dueDay: i % 28 + 1,
  paid: false, recurrence: 'havi', paidByMonth: {'2026-03': true}, paidAmounts: {'2026-03': 8000},
}));
const expenses = Array.from({length: 2000}, (_, i) => ({
  id: 'e' + i, purchasedAt: '2026-02-15', amount: i + 1, shoppingPurchaseGroupId: 'p' + i,
}));
const shopping = expenses.map((item, i) => ({
  id: 's' + i, purchasedOn: item.purchasedAt, amount: item.amount, completed: true,
  purchaseGroupId: i % 2 ? item.shoppingPurchaseGroupId : 'solo' + i,
}));
const byId = new Map(tasks.map(t => [t.id, t]));
const valid = new Set(byId.keys());
const linked = new Map(expenses.map(e => [e.shoppingPurchaseGroupId, e]));
const before = () => baseline(tasks, expenses, shopping, 'dueDate', today, byId, valid, linked);
const after = () => calculateYearlyStatistics(tasks, expenses, shopping, 'dueDate', today);

// A sebességet egyenértékű (hibamentes) példán mérjük, az eltérő összegeket
// eredményező hibás eseteket a test-finance.cjs ellenőrzi.
assert.deepEqual(before(), after());
function measure(fn) {
  const start = performance.now();
  fn();
  return performance.now() - start;
}
const oldTimes = [], newTimes = [];
for (let i = 0; i < 13; i++) {
  if (i % 2) { oldTimes.push(measure(before)); newTimes.push(measure(after)); }
  else { newTimes.push(measure(after)); oldTimes.push(measure(before)); }
}
const median = values => Number(values.slice(2).sort((a,b) => a - b)[5].toFixed(2));
console.log({node: process.version, samples: 11, years: 3, tasks: tasks.length, expenses: expenses.length,
  shopping: shopping.length, medianMs: {before: median(oldTimes), after: median(newTimes)}});
