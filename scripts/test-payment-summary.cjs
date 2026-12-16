const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const sourcePath = path.join(__dirname, '../src/notifications/paymentSummary.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const moduleExports = {};
vm.runInNewContext(compiled, { exports: moduleExports }, { filename: sourcePath });
const { buildPaymentSummary, createPaymentSummarySync } = moduleExports;
const money = (amount) => `${amount} Ft`;
const entry = (title, amount, extra = {}) => {
  const task = { title, amount, itemType: 'payment' };
  return { task, settlementTask: task, settlementIsPaid: false, settlementConflict: false,
    activityStatus: 'late', ...extra };
};

function mockAdapter() {
  const state = { shown: undefined, shows: 0, dismissals: 0, access: 'ready' };
  return {
    state,
    adapter: {
      availability: async () => state.access,
      presented: async () => state.shown,
      show: async (summary) => { state.shown = summary; state.shows += 1; },
      dismiss: async () => { state.shown = undefined; state.dismissals += 1; },
    },
  };
}

async function main() {
  const tests = [];
  const test = async (name, run) => { await run(); tests.push(name); console.log(`PASS ${name}`); };
  const twoPayments = buildPaymentSummary([entry('Biztosítás', 18000), entry('Internet', 5000)], money);

  await test('Only active unpaid payments, including overdue, enter the summary', () => {
    const result = buildPaymentSummary([
      entry('Lejárt', 18000), entry('Ma', 5000, { activityStatus: 'active' }),
      entry('Közelgő', 2000, { activityStatus: 'upcoming' }),
      entry('Már fizetve', 3000, { settlementIsPaid: true }),
      entry('Jövő év', 4000, { activityStatus: 'background' }),
      entry('Rendezett', 5000, { activityStatus: 'settled' }),
      entry('Diktálás', undefined, { task: { title: 'Diktálás', itemType: 'reminder' } }),
    ], money);
    assert.equal(result.count, 3);
    assert.equal(result.knownAmount, 25000);
    assert.ok(!result.body.includes('Diktálás'));
  });
  await test('Covered billing period uses the settlement amount, not the parent estimate', () => {
    const result = buildPaymentSummary([entry('Villany', 20000, {
      settlementTask: { title: 'Villany', amount: 60000, monthlyAmount: 10000 },
    })], money);
    assert.equal(result.knownAmount, 10000);
  });
  await test('Unknown and conflicting amounts are not presented as a complete total', () => {
    const result = buildPaymentSummary([
      entry('Ismert', 3000), entry('Ismeretlen', undefined),
      entry('Átfedés', 20000, { settlementConflict: true }),
    ], money);
    assert.equal(result.knownAmount, 3000);
    assert.equal(result.unknownAmountCount, 2);
    assert.match(result.body, /Ismert részösszeg: 3000 Ft.*2 tétel összeg nélkül/);
    assert.match(buildPaymentSummary([entry('Nincs', undefined)], money).body, /Összeg nincs megadva/);
    assert.equal(buildPaymentSummary([entry('Nulla', 0)], money).unknownAmountCount, 0);
  });
  await test('All settled results in no notification', () => {
    assert.equal(buildPaymentSummary([entry('Kész', 3000, { settlementIsPaid: true })], money), null);
    assert.equal(buildPaymentSummary([], money), null);
  });
  await test('Refresh, settle last payment, and undo converge to the correct notification', async () => {
    const { state, adapter } = mockAdapter();
    const sync = createPaymentSummarySync(adapter);
    await sync(twoPayments, true);
    await sync(twoPayments, true);
    assert.equal(state.shows, 1, 'unchanged notification must not be posted again');
    const remaining = buildPaymentSummary([entry('Internet', 5000)], money);
    await sync(remaining, true);
    assert.equal(state.shown.count, 1);
    await sync(null, true);
    assert.equal(state.shown, undefined);
    await sync(remaining, true);
    assert.equal(state.shown.count, 1);
  });
  await test('Permission and channel denial do not post; enabling permission retries', async () => {
    const { state, adapter } = mockAdapter();
    const sync = createPaymentSummarySync(adapter);
    for (const access of ['permissionDenied', 'channelDisabled']) {
      state.access = access;
      assert.equal(await sync(twoPayments, true), access);
      assert.equal(state.shows, 0);
    }
    state.access = 'ready';
    await sync(twoPayments, true);
    assert.equal(state.shows, 1);
    state.access = 'permissionDenied';
    await sync(twoPayments, false);
    assert.equal(state.shown, undefined, 'disabled state clears even without permission');
  });
  await test('A slow old permission check cannot restore a settled or disabled summary', async () => {
    const { state, adapter } = mockAdapter();
    let release;
    let entered;
    const started = new Promise((resolve) => { entered = resolve; });
    const normalAccess = adapter.availability;
    adapter.availability = () => { entered(); return new Promise((resolve) => { release = resolve; }); };
    const sync = createPaymentSummarySync(adapter);
    const first = sync(twoPayments, true);
    await started;
    const second = sync(null, false);
    adapter.availability = normalAccess;
    release('ready');
    await Promise.all([first, second]);
    assert.equal(state.shows, 0);
    assert.equal(state.shown, undefined);
  });
  await test('Queue recovers after an Android API error', async () => {
    const { state, adapter } = mockAdapter();
    const normalShow = adapter.show;
    adapter.show = async () => { throw new Error('Temporary Android failure'); };
    const sync = createPaymentSummarySync(adapter);
    await assert.rejects(sync(twoPayments, true), /Temporary Android failure/);
    adapter.show = normalShow;
    await sync(twoPayments, true);
    assert.equal(state.shown.count, 2);
  });
  await test('Manually dismissed notification is restored on next sync', async () => {
    const { state, adapter } = mockAdapter();
    const sync = createPaymentSummarySync(adapter);
    await sync(twoPayments, true);
    state.shown = undefined;
    await sync(twoPayments, true);
    assert.equal(state.shows, 2);
  });
  console.log(`${tests.length} notification tests passed.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
