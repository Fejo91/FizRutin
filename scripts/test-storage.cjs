require('./register-ts.cjs');
const assert = require('node:assert/strict');
const {createStorage} = require('../src/home/storage');
const {createLedgerStorage, readLedgerStorage, keys} = require('../src/home/persistLedger');
const {emptyHome,changeStock,validateHome} = require('../src/home/ledger');
const {saveItem,completeShopping,moveStock,syncShoppingDetails,undoShopping}=require('../src/home/stock');
const a = '@fizrutin/expenses', b = '@fizrutin/home';
const journal = '@fizrutin/import-transaction';
const data = new Map([[a, 'partial'],[journal,JSON.stringify({ version:1, originals:[[a,'v9'],[b,null]] })]]);
const indexKey = '@fizrutin/v10-index';
const staged = [];
let fail;
const store = {
  async getAllKeys(){return [...data.keys()]},
  async getItem(k){ return data.get(k) ?? null },
  async setItem(k,v){ if(fail === 'commit') throw Error('commit'); data.set(k,v) },
  async removeItem(k){ data.delete(k) },
  async multiGet(keys){ return keys.map(k=>[k,data.get(k) ?? null]) },
  async multiRemove(keys){ if(fail==='cleanup') throw Error('cleanup'); keys.forEach(k=>data.delete(k)) },
  async multiSet(entries){
    for(const [k,v] of entries){
      assert.ok(v.length<=180000);
      staged.push(k);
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
  const committed = writes.length;
  await ledgerStorage.write({...bought,expenses:[...bought.expenses]},true);
  assert.equal(writes.length,committed,'Azonos tartalmú új tömbnél nem kell írni.');
  await ledgerStorage.write({...bought,expenses:[{id:'sample'}]},true);
  assert.deepEqual(writes.at(-1),[keys.expenses]);
  await ledgerStorage.write(bought,true,[['@fizrutin/tasks','[]']]);
  assert.ok(writes.at(-1).includes(keys.movements));
  await journalPages(initial);
  await migrations(initial,bought);
  await pages(bought);
  await damagedImport(initial,bought);
  console.log('OK: közös készlet, mozgás és vásárlás, megszakítás és ismételt mentés');
  console.log('OK: régi napló, tranzakciómegszakítás, újraindítás, darabolt Unicode és hiányzó adatrész');
})().catch(err=>{console.error(err); process.exitCode=1});

const plain = obj=>JSON.parse(JSON.stringify(obj));
async function load(paged = true) {
  const raw = await readLedgerStorage(createStorage(store));
  assert.equal(raw.paged, paged);
  const ledger = {home:raw.home,shopping:JSON.parse(raw.rawShopping),expenses:JSON.parse(raw.rawExpenses)};
  validateHome(ledger.home,ledger.shopping,ledger.expenses);
  return ledger;
}

async function journalPages(initial) {
  data.clear();
  const db=createStorage(store);
  const {items,requests,movements,...stock}=initial.home.stock;
  const legacy={...initial.home,stock,layout:1};
  await db.multiSet([[keys.home,JSON.stringify(legacy)],[keys.active,'true'],
    [keys.expenses,'[]'],[keys.shopping,JSON.stringify(initial.shopping)],
    [keys.items,JSON.stringify(items)],[keys.requests,JSON.stringify(requests)],[keys.movements,JSON.stringify(movements)]]);
  assert.deepEqual(await load(false),plain(initial));
  const writer=createLedgerStorage(db.multiSet);
  await writer.write(initial,true);
  assert.deepEqual(await load(),plain(initial));
  const topic={id:'a',kind:'general',name:'Kert',archived:false};
  const entry=i=>({id:'j'+i,vehicleId:'a',title:'Metszés',date:'1999-02-28'});
  const garage={vehicles:[topic],plans:[],entries:Array.from({length:130},(_,i)=>entry(i))};
  const next={...initial,home:{...initial.home,garage}};
  await writer.write(next,true);
  assert.deepEqual(await load(),plain(next));
  const more={...next,home:{...next.home,garage:{...garage,entries:[entry(130),...garage.entries]}}};
  fail='commit';
  await assert.rejects(writer.write(more,true));
  fail=undefined;
  assert.deepEqual(await load(),plain(next));
  staged.length=0;
  await writer.write(more,true);
  assert.deepEqual(staged.filter(k=>k.startsWith(keys.entries+'/page/')).map(k=>k.split('/')[3]),['2']);
  assert.deepEqual(await load(),plain(more));
  staged.length=0;
  await writer.write({...more,home:{...more.home,alerts:{mode:'off',time:'09:00'}}},true);
  assert.equal(staged.some(k=>k.startsWith(keys.entries)),false);
  await writer.write(initial,true);
  assert.deepEqual(await load(),plain(initial));
  console.log('OK: korábbi lapos formátum, 131 naplósor, íráshiba és visszaállítás');
}

async function migrations(initial,bought) {
  const db = createStorage(store);
  const {movements,...stock} = initial.home.stock;
  for (const inline of [true,false]) {
    data.clear();
    const records = {
      [keys.expenses]: '[]', [keys.active]: 'true', [keys.shopping]: JSON.stringify(initial.shopping),
      [keys.home]: JSON.stringify(inline ? initial.home : {...initial.home,stock}),
      ...inline ? {} : {[keys.movements]:JSON.stringify(movements)},
    };
    const index = {};
    for (const [k,v] of Object.entries(records)) {
      index[k] = {slot:1,count:1,size:v.length};
      data.set(k+'/v10/1/0',v);
    }
    data.set(indexKey, JSON.stringify(index));
    assert.deepEqual(await load(false),plain(initial));
    assert.equal(await db.fingerprint([keys.home]),null);
    const writer = createLedgerStorage(db.multiSet);
    for (const phase of ['write','commit']) {
      fail = phase;
      await assert.rejects(writer.write(bought,true));
      fail = undefined;
      await createStorage(store).recoverPendingImportTransaction();
      assert.deepEqual(await load(false),plain(initial));
    }
    await writer.write(initial,true);
    assert.deepEqual(await load(),plain(initial));
    const stamp = await db.fingerprint(Object.values(keys));
    assert.ok(stamp);
    assert.equal(await db.hasItem(keys.items),true);
    assert.equal(await db.hasItem('@fizrutin/none'),false);
    await writer.write(initial,true,[['@fizrutin/tasks','[]']]);
    assert.equal(await db.fingerprint(Object.values(keys)),stamp);
    await writer.write(bought,true);
    assert.notEqual(await db.fingerprint(Object.values(keys)),stamp);
    assert.deepEqual(await load(),plain(bought));
  }
  console.log('OK: v10 beágyazott és külön mozgásnapló, megszakított migráció, ujjlenyomat');
}

async function pages(bought) {
  const db = createStorage(store);
  const writer = createLedgerStorage(db.multiSet);
  let ledger = await load();
  writer.hydrate(ledger,true);
  staged.length=0;
  await writer.write(ledger,true);
  assert.equal(staged.length,0);
  ledger = changeStock(ledger,s=>saveItem(s,{title:'Minta 2',quantity:500},'second'));
  const consume = l=>changeStock(l,s=>moveStock(s,'second','Felhasználás',1));
  const pending = [];
  for (let i=0;i<200;i++) {
    ledger = consume(ledger);
    pending.push(writer.write(ledger,true));
  }
  await Promise.all(pending);
  assert.deepEqual(await load(),plain(ledger));
  function movementWrites() {
    return staged.filter(k=>k.startsWith(keys.movements+'/page/')).map(k=>Number(k.split('/')[3]));
  }
  staged.length=0;
  ledger=consume(ledger);
  await writer.write(ledger,true);
  assert.deepEqual(movementWrites(),[2]);
  assert.equal(staged.length,2,'Csak az érintett tétel- és naplólap változott.');
  staged.length=0;
  ledger=changeStock(ledger,s=>syncShoppingDetails({...s,shopping:s.shopping.map(r=>({...r,amount:600}))}));
  await writer.write(ledger,true);
  assert.deepEqual(movementWrites(),[0]);
  assert.equal((await load()).home.stock.movements.at(-2).unitPrice,300);
  const undone=changeStock(ledger,s=>undoShopping(s,s.shopping[0].id));
  fail='write';
  await assert.rejects(writer.write(undone,true));
  fail=undefined;
  assert.deepEqual(await load(),plain(ledger));
  staged.length=0;
  await writer.write(undone,true);
  assert.deepEqual(movementWrites(),[2]);
  assert.deepEqual(await load(),plain(undone));
  fail='commit';
  await assert.rejects(writer.write(bought,false,[['@fizrutin/tasks','["changed"]']]));
  fail=undefined;
  await db.recoverPendingImportTransaction();
  assert.deepEqual(await load(),plain(undone));
  assert.equal(await db.getItem('@fizrutin/tasks'),'[]');
  await writer.write(bought,false,[['@fizrutin/tasks','["changed"]']]);
  assert.deepEqual(await load(),plain(bought));
  assert.equal(await db.getItem('@fizrutin/tasks'),'["changed"]');
  const pages = [...data.keys()].filter(k=>k.startsWith(keys.movements+'/page/'));
  assert.equal(pages.length,1);
  const page = pages[0];
  const value = data.get(page);
  data.set(page,'x'+value.slice(1));
  await assert.rejects(load(),/sérült/);
  data.delete(page);
  await assert.rejects(load(),/hiányzik/);
  data.set(page,value);
  const manifest = data.get(indexKey);
  data.set(indexKey,manifest.replace('stock-items','stock-iXems'));
  await assert.rejects(load(),/sérült/);
  await assert.rejects(db.recoverPendingImportTransaction(),/sérült/);
  assert.equal(data.get(page),value);
  data.set(indexKey,manifest);
  assert.deepEqual(await load(),plain(bought));
  console.log('OK: 200 gyors írás, régi ármódosítás, visszavonás, lapzsugorítás, sérült lap és index');
}

async function damagedImport(initial,bought) {
  const db = createStorage(store);
  const writer = createLedgerStorage(db.multiSet,db.replaceDamaged);
  const extra=[['@fizrutin/tasks','[]'],['@fizrutin/settings','{}']];
  data.delete(indexKey);
  await assert.rejects(db.recoverPendingImportTransaction(),/hiányos/);
  data.set(indexKey,'p1:0:broken');
  data.set(journal,'invalid');
  data.set('@fizrutin/before-restore','v9');
  const damaged=new Map(data);
  await assert.rejects(writer.write(initial,true,[extra[0]],true),/teljes/);
  assert.deepEqual(data,damaged);
  for (const phase of ['write','commit']) {
    fail=phase;
    await assert.rejects(writer.write(initial,true,extra,true));
    assert.deepEqual(data,damaged);
  }
  fail=undefined;
  await writer.write(initial,true,extra,true);
  const restart=createStorage(store);
  await restart.recoverPendingImportTransaction();
  assert.equal(await restart.getItem('@fizrutin/before-restore'),null);
  assert.equal(await restart.getItem('@fizrutin/tasks'),'[]');
  assert.deepEqual(await load(),plain(initial));
  await writer.write(bought,false);
  await restart.recoverPendingImportTransaction();
  assert.deepEqual(await load(),plain(bought));
  const manifest=data.get(indexKey);
  const {space}=JSON.parse(manifest.slice(manifest.indexOf(':',3)+1));
  assert.equal(data.get(space+'damaged-index'),damaged.get(indexKey));
  for (const [k,v] of damaged) if(k!==indexKey) assert.equal(data.get(k),v);
  console.log('OK: sérült index megtartása, megszakításbiztos teljes import, új névtér és újraindítás');
}
