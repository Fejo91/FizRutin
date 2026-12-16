require('./register-ts.cjs');
const assert = require('node:assert/strict');
const {createStorage} = require('../src/home/storage');
const {createLedgerStorage, readLedgerStorage, keys} = require('../src/home/persistLedger');
const {emptyHome,changeStock,validateHome} = require('../src/home/ledger');
const {saveItem,completeShopping}=require('../src/home/stock');
const a = '@fizrutin/expenses', b = '@fizrutin/home';
const journal = '@fizrutin/import-transaction';
const data = new Map([[a, 'partial'],[journal,JSON.stringify({ version:1, originals:[[a,'v9'],[b,null]] })]]);
let fail;
const store = {
  async getItem(k){ return data.get(k) ?? null },
  async setItem(k,v){ if(fail === 'commit') throw Error('commit'); data.set(k,v) },
  async removeItem(k){ data.delete(k) },
  async multiGet(keys){ return keys.map(k=>[k,data.get(k) ?? null]) },
  async multiRemove(keys){ if(fail==='cleanup') throw Error('cleanup'); keys.forEach(k=>data.delete(k)) },
  async multiSet(entries){
    for(const [k,v] of entries){
      assert.ok(v.length<=180000);
      data.set(k,Buffer.from(v).toString());
      if(fail==='write') throw Error('write');
    }
  }
};
(async()=>{
  const db = createStorage(store);
  await db.recoverPendingImportTransaction();
  assert.equal(await db.getItem(a),'v9');
  assert.equal(await db.getItem(b),null);
  const large = 'é'.repeat(179999)+'🛒'+'ő'.repeat(2500000);
  for(const phase of ['write','commit']){
    fail = phase;
    await assert.rejects(db.multiSet([[a,'partial'],[b,'wrong']]));
    assert.equal(await createStorage(store).getItem(a),'v9');
    assert.equal(await db.getItem(b),null);
  }
  fail='cleanup';
  await db.multiSet([[a,'v10'],[b,large]]);
  assert.equal(await createStorage(store).getItem(b),large);
  fail='commit';
  await assert.rejects(db.multiSet([[a,'partial'],[b,'wrong']]));
  assert.equal(await db.getItem(a),'v10');
  assert.equal(await db.getItem(b),large);
  data.delete(b+'/v10/0/1');
  await assert.rejects(db.getItem(b),/hiányzik/);
  data.clear();
  fail=undefined;
  const writes=[];
  const ledgerStorage=createLedgerStorage(entries=>{
    writes.push(entries.map(([k])=>k));
    return db.multiSet(entries);
  });
  const initial=changeStock({home:emptyHome(),shopping:[],expenses:[]},s=>saveItem(s,
    {title:'Minta',quantity:1,minimum:1,target:3,autoList:true}));
  const bought=changeStock(initial,s=>completeShopping(s,[s.shopping[0].id],'2026-02-02'));
  async function reload() {
    const raw=await readLedgerStorage(createStorage(store));
    const shopping=JSON.parse(raw.rawShopping);
    const home=validateHome(raw.home,shopping,JSON.parse(raw.rawExpenses));
    return {quantity:home.stock.items[0].quantity,count:home.stock.movements.length,completed:shopping[0].completed};
  }
  await ledgerStorage.write(initial,true,[['@fizrutin/tasks','[]']]);
  fail='commit';
  await assert.rejects(ledgerStorage.write(bought,true));
  assert.deepEqual(await reload(),{quantity:1,count:1,completed:false});
  fail=undefined;
  await ledgerStorage.write(bought,true);
  assert.deepEqual(await reload(),{quantity:3,count:2,completed:true});
  await ledgerStorage.write({...bought,expenses:[...bought.expenses]},true);
  assert.deepEqual(writes.at(-1),[keys.expenses]);
  await ledgerStorage.write(bought,true,[['@fizrutin/tasks','[]']]);
  assert.ok(writes.at(-1).includes(keys.movements));
  console.log('OK: közös készlet, mozgás és vásárlás, megszakítás és ismételt mentés');
  console.log('OK: régi napló, tranzakciómegszakítás, újraindítás, darabolt Unicode és hiányzó adatrész');
})().catch(err=>{console.error(err); process.exitCode=1});
