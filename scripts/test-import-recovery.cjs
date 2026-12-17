require('./register-ts.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createStorage, UncertainWrite} = require('../src/home/storage');
const {readLedgerStorage,keys} = require('../src/home/persistLedger');
const {createStorageSession} = require('../src/home/storageSession');
const {beforeRestoreKey} = require('../src/home/backupPolicy');
const {emptyHome,validateHome} = require('../src/home/ledger');

const index='@fizrutin/v10-index',tasks='@fizrutin/tasks',settings='@fizrutin/settings';
const model=tag=>({
  home:emptyHome(),shopping:[],
  expenses:Array.from({length:65},(_,i)=>({
    id:tag+'-'+i,merchant:tag,amount:i+1,purchasedAt:'2026-01-01',source:'manual'
  })),
});
const extra=(tag,damaged=false)=>[
  [tasks,JSON.stringify([{id:tag,title:tag,dueMonth:1,dueDay:1,dueYear:2026,paid:false}])],
  [settings,JSON.stringify({shoppingActive:tag==='A'})],
  ...damaged?[]:[[beforeRestoreKey,'másolat-'+tag]],
];

function disk() {
  const rows=new Map();
  const store={
    rows,
    async getAllKeys(){return [...rows.keys()]},
    async getItem(k){
      if (store.unreadable && k===index) throw Error('A tárhely nem olvasható.');
      return rows.get(k)??null;
    },
    async multiGet(keys){return keys.map(k=>[k,rows.get(k)??null]);},
    async multiSet(pairs){for (const [k,v] of pairs) rows.set(k,v);},
    async multiRemove(keys){for (const k of keys) rows.delete(k);},
    async setItem(k,v){
      assert.equal(k,index);
      if (store.phase==='unknownBefore') store.unreadable=true;
      if (store.phase==='before' || store.phase==='unknownBefore') throw Error('SQLITE_FULL');
      rows.set(k,v);
      if (store.phase==='unreadable') store.unreadable=true;
      if (store.phase==='badPage') {
        const key=keys.expenses+'/page/0/v10/1/0';
        store.damaged=[key,rows.get(key)];
        rows.set(key,'[]');
      }
      if (store.phase) throw Error('postcommit');
    },
  };
  return store;
}

async function load(db,session) {
  const {home,rawExpenses,rawShopping,active}=await readLedgerStorage(db);
  const result={home,expenses:JSON.parse(rawExpenses),shopping:JSON.parse(rawShopping)};
  validateHome(home,result.shopping,result.expenses);
  session?.ledgerStorage.hydrate(result,active==='true');
  return result;
}

async function addAndVerify(store,session,view,tag) {
  // A 66. sor újraírásakor a hátsó 64-es lap változatlan. Ha a
  // gyorsítótár és a felület az előző állapotra mutat, itt keveredne a két lista.
  const next={...view,expenses:[{...view.expenses[0],id:'friss'},...view.expenses]};
  await session.queueAppStorageWrite(()=>session.ledgerStorage.write(next,tag==='A'));
  const reopened=createStorage(store);
  const saved=await load(reopened);
  assert.equal(saved.expenses.length,66);
  assert.equal(saved.expenses[0].id,'friss');
  assert.deepEqual(saved.expenses.slice(1),model(tag).expenses);
  assert.equal(await reopened.getItem(keys.active),String(tag==='A'));
  assert.equal(await reopened.getItem(tasks),extra(tag)[0][1]);
  assert.equal(await reopened.getItem(settings),extra(tag)[1][1]);
}

test('65 + 65 költés → indexhiba → új költés: a felület és a mentett lapok pontosan egy állapotot tartalmaznak',async()=>{
  for (const phase of ['before','after']) {
    const store=disk(),db=createStorage(store),session=createStorageSession(db,()=>assert.fail());
    let view=model('A');
    const imported=model('B');
    await session.ledgerStorage.write(view,true,extra('A'));
    store.phase=phase;
    const result=session.queueAppStorageWrite(()=>session.ledgerStorage.write(imported,false,extra('B')));
    if (phase==='before') await assert.rejects(result,/SQLITE_FULL/);
    else {
      assert.equal(await result,'verified');
      view=imported;
    }
    store.phase=undefined;
    assert.equal(db.isLocked(),false);
    const tag=phase==='before'?'A':'B';
    assert.equal(await db.getItem(beforeRestoreKey),'másolat-'+tag);
    await addAndVerify(store,session,view,tag);
  }
});

test('Hibás visszaolvasás: az elavult várakozó írások és a régi felület az ellenőrzés után is tiltva maradnak',async()=>{
  for (const phase of ['unknownBefore','unreadable','badPage']) {
    const store=disk(),db=createStorage(store);
    let restarts=0,staleWrites=0;
    const session=createStorageSession(db,()=>restarts++);
    const original=model('A');
    await session.ledgerStorage.write(original,true,extra('A'));
    store.phase=phase;
    const queued=session.queueAppStorageWrite(()=>session.ledgerStorage.write(model('B'),false,extra('B')));
    const stale=()=>session.queueAppStorageWrite(()=>{
      staleWrites++;
      return session.ledgerStorage.write(original,true);
    });
    await Promise.all([assert.rejects(queued,UncertainWrite),assert.rejects(stale(),UncertainWrite)]);
    assert.equal(restarts,1);
    assert.equal(db.isLocked(),true);
    const untouched=new Map(store.rows);
    await assert.rejects(db.setItem(tasks,'[]'),UncertainWrite);
    await assert.rejects(db.replaceDamaged(extra('A',true)),UncertainWrite);
    await assert.rejects(db.recoverPendingImportTransaction(),UncertainWrite);
    await assert.rejects(session.ready(),UncertainWrite);
    assert.deepEqual(store.rows,untouched);
    store.phase=undefined;
    store.unreadable=false;
    if (store.damaged) store.rows.set(...store.damaged);
    const nextSession=createStorageSession(db,()=>assert.fail());
    const tag=phase==='unknownBefore'?'A':'B';
    assert.deepEqual(await db.recoverPendingImportTransaction(),{outcome:tag==='A'?'unchanged':'applied',isImport:true});
    const loaded=await load(db,nextSession);
    assert.deepEqual(loaded.expenses,model(tag).expenses);
    await assert.rejects(stale(),UncertainWrite);
    assert.equal(staleWrites,0);
    await addAndVerify(store,nextSession,loaded,tag);
  }
});

test('Sérült indexből teljes import: a már sikerült csere utólagos hibája nem távolítja el a működő rekeszt',async()=>{
  const store=disk(),db=createStorage(store),session=createStorageSession(db,()=>assert.fail());
  store.rows.set(index,'p1:0:broken');
  store.phase='after';
  const imported=model('B');
  assert.equal(await session.ledgerStorage.write(imported,false,extra('B',true),true),'verified');
  assert.ok([...store.rows].some(([k,v])=>k.endsWith('/damaged-index') && v==='p1:0:broken'));
  store.phase=undefined;
  await addAndVerify(store,session,imported,'B');
});
