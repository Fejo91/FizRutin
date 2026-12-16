require('./register-ts.cjs');
const assert = require('node:assert/strict');
const {createStorage} = require('../src/home/storage');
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
  console.log('OK: régi napló, tranzakciómegszakítás, újraindítás, darabolt Unicode és hiányzó adatrész');
})().catch(err=>{console.error(err); process.exitCode=1});
