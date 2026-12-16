require('./register-ts.cjs');
const assert = require('node:assert/strict');
const loadAppLogic = require('./load-app-logic.cjs');
const {test} = require('node:test');
const {emptyHome, changeStock, changeDeadline, validateHome} = require('../src/home/ledger');
const {completeShopping, saveItem, archiveItem, undoShopping, syncShoppingDetails} = require('../src/home/stock');
const {saveRenewal, newDeadline, saveDeadline, getAssetDates} = require('../src/home/deadlines');

const selfTests = ['CoverageAllocation','MonthlyBillSummary','PaymentRecurrence','ShoppingPurchase','ReceiptParser'].map(k=>'run'+k+'SelfTests');
const names = [...selfTests,'parseBackup','createBackupPayload','buildShoppingPurchaseGroups','normalizeTasks'];
const api = loadAppLogic(names,{validateHome,emptyHome});
for(const name of selfTests) test('33 – '+name,()=>{
  const results=api[name]();
  assert.ok(results.length);
  assert.deepEqual(results.filter(item=>!item.pass),[]);
  console.log(name,results.length);
});
const settings = {visibilityModeAfterPaid:'hideUntilNext',statisticsBasis:'dueDate',showBackgroundSectionExpanded:false,
  shoppingActive:true,paymentSummaryEnabled:false};
const task = {id:'t', title:'Havi díj', dueMonth:1,dueDay:15,dueYear:2026, recurrence:'havi', paid:false, notificationIds:['local-id']};
const empty = {home:emptyHome(),shopping:[],expenses:[]};
const fresh = () => {
  let data=changeStock(empty,s=>saveItem(s,{title:'Teszt A',quantity:1,minimum:1,target:3,autoList:true},'a'));
  data=changeStock(data,s=>saveItem(s,{title:'Teszt B',kind:'durable',quantity:1},'b'),
    {itemId:'b',warrantyStart:'2025-01-01',warrantyEnd:'2028-01-01',maintenance:'2026-03-01'});
  const doc = newDeadline('Teszt C','2026-06-01');
  const book=saveRenewal({state:saveDeadline(data.home.documents,doc),expenses:[]},doc.id,
    {id:'renew',previousDue:doc.due,renewedOn:'2026-05-30',start:'2026-06-01',due:'2027-06-01',cost:1200,booked:true});
  data={...data,home:{...data.home,documents:book.state},expenses:book.expenses};
  data=changeStock(data,s=>completeShopping({...s,shopping:s.shopping.map(r=>({...r,amount:400}))},
    [s.shopping[0].id],'2026-02-02','group'));
  return {...data,expenses:[...data.expenses,{id:'bill',merchant:'Áruház',amount:420,purchasedAt:'2026-02-02',
    category:'egyéb',source:'ocr',shoppingPurchaseGroupId:'group'}]};
};
const json = x=>JSON.parse(JSON.stringify(x));
const payload = data=>json(api.createBackupPayload([task],data.expenses,data.shopping,settings,data.home));

test('29 – v9 és régi részleges mentés',()=>{
  const old={version:9,settings,tasks:[task],expenses:[],shoppingList:[{id:'q',title:'Teszt',quantity:'2 nagy csomag',completed:false}]};
  const from=api.parseBackup(old,settings,fresh());
  assert.equal(from.shoppingList[0].quantity,'2 nagy csomag');
  assert.deepEqual(from.home,emptyHome());
  assert.equal(from.settings.paymentSummaryEnabled,false);
  const existing=fresh();
  assert.deepEqual(api.parseBackup([task],settings,existing).home,existing.home);
});

const {requestAction, receive, resizeShopping, deleteShopping} = require('../src/home/stock');
const {indexAssetDates} = require('../src/home/deadlines');
const {plain} = require('../src/home/types');
const {needsExternalCopy, confirmExternalCopy, alreadyBackedUp, recoveryEntry, beforeRestoreKey} = require('../src/home/backupPolicy');
const reload = data=>{
  const result = api.parseBackup(payload(data),settings,empty);
  return {home:result.home,shopping:result.shoppingList,expenses:result.expenses};
};
const total = data => {
  const links=new Set(data.expenses.map(e=>e.shoppingPurchaseGroupId));
  return data.expenses.reduce((n,e)=>n+e.amount,0)+api.buildShoppingPurchaseGroups(data.shopping)
    .reduce((n,g)=>n+(links.has(g.id)?0:g.totalAmount||0),0);
};

test('Nyugta: újraindítás, import, külön vásárlás, törlés és helyreállítás',()=>{
  let original=fresh();
  const id=original.shopping[0].id;
  let data=reload(changeStock(original,s=>undoShopping(s,id)));
  const bad=payload(data);
  bad.expenses.at(-1).pendingReceipt.rows[0].request='missing';
  assert.throws(()=>api.parseBackup(bad,settings,empty));
  let choice;
  const restored=changeStock(data,s=>completeShopping(s,[id],'2026-03-01'),undefined,c=>choice=c);
  assert.equal(choice.before,data);
  assert.equal(choice.restored,restored);
  assert.equal(total(reload(restored)),total(original));
  assert.equal(restored.shopping[0].purchaseGroupId,'group');
  assert.equal(restored.shopping[0].purchasedOn,'2026-02-02');
  assert.equal(restored.home.stock.items.find(i=>i.id==='a').lastPurchaseDate,'2026-02-02');
  assert.equal(total(reload(choice.separate)),total(original)+400);
  assert.equal(choice.separate.expenses.at(-1).pendingReceipt,undefined);
  assert.equal(total(reload(changeStock(original,s=>deleteShopping(s,id)))),total(original));
});

test('Közös nyugta: csak a visszavont sor kerül vissza, azonos ár és nap nem köt össze másik sort',()=>{
  const row = id=>({title:'Teszt',amount:250,category:'egyéb',id,createdAt:'2026-01-01T10:00:00Z',completed:false});
  const day='2026-01-01';
  let data=changeStock({...empty,shopping:[row('a'),row('b'),row('c')]},s=>completeShopping(s,['a','b'],day,'g'));
  data.expenses=[{id:'one',merchant:'Bolt',amount:500,source:'manual',category:'egyéb',purchasedAt:day,shoppingPurchaseGroupId:'g'}];
  data=reload(changeStock(data,s=>undoShopping(s,'a')));
  const edited=changeStock({...data,shopping:data.shopping.map(r=>r.id==='a'?{...r,amount:undefined,quantity:'8 db'}:r)},
    s=>completeShopping(s,['a'],day));
  assert.equal(edited.shopping.find(r=>r.id==='a').amount,undefined);
  const mixed=reload(changeStock(data,s=>completeShopping(s,['a','c'],day)));
  assert.equal(total(mixed),750);
  assert.equal(mixed.shopping.filter(r=>r.purchaseGroupId==='g').length,2);
  data=reload(changeStock(data,s=>undoShopping(s,'b')));
  assert.equal(total(reload(changeStock(data,s=>completeShopping(s,['a','b'],day)))),500);
  assert.equal(total(reload(changeStock(data,s=>deleteShopping(s,'a')))),500);
});

test('Megrendelés részátvétele: a dátum és az egységár visszaáll új sorazonosítónál is',()=>{
  let data=changeStock(empty,s=>saveItem(s,{title:'A',autoList:true,minimum:1,target:5},'a'));
  const id=data.shopping[0].procurementId;
  assert.throws(()=>changeStock(data,s=>receive(s,id,2,400,'2099-01-01')),/jövőbeli/);
  assert.throws(()=>changeStock(data,s=>completeShopping(s,[s.shopping[0].id],'2099-01-01')),/jövőbeli/);
  data=changeStock(data,s=>resizeShopping({...s,shopping:s.shopping.map(r=>({...r,amount:500}))},s.shopping[0].id,4));
  assert.equal(data.shopping[0].amount,undefined);
  data=changeStock(data,s=>requestAction(s,id,'order','2099-01-01'));
  data=changeStock(data,s=>receive(s,id,2,400,'2026-02-02'));
  const row=data.shopping[0];
  data.expenses=[{id:'receipt',merchant:'Teszt',category:'egyéb',amount:400,purchasedAt:row.purchasedOn,source:'manual',shoppingPurchaseGroupId:row.purchaseGroupId}];
  data=reload(changeStock(data,s=>undoShopping(s,row.id)));
  data=reload(changeStock(data,s=>receive(s,id,2,undefined,'2026-02-10')));
  assert.notEqual(row.id,data.shopping[0].id);
  assert.equal(total(data),400);
  assert.equal(data.home.stock.items[0].lastUnitPrice,200);
  assert.equal(data.home.stock.items[0].lastPurchaseDate,row.purchasedOn);
});

test('Két egyforma mennyiségű részlet: nyugtaválasztás, összevont átvétel csak jóváhagyással',()=>{
  let data=changeStock(empty,s=>saveItem(s,{title:'A',autoList:true,minimum:1,target:4},'a'));
  const id=data.shopping[0].procurementId;
  data=changeStock(data,s=>requestAction(s,id,'order'));
  for (const amount of [100,200]) {
    data=changeStock(data,s=>receive(s,id,2,amount,'2026-03-03'));
    const row=data.shopping.find(r=>r.amount===amount);
    data.expenses=[...data.expenses,{id:'receipt'+amount,merchant:'Bolt',category:'egyéb',amount,
      purchasedAt:row.purchasedOn,source:'manual',shoppingPurchaseGroupId:row.purchaseGroupId}];
  }
  for (const row of data.shopping) data=reload(changeStock(data,s=>undoShopping(s,row.id)));
  const together=s=>receive(s,id,4,300,'2026-03-04');
  assert.throws(()=>changeStock(data,together),/nyugta/);
  let choice;
  assert.equal(changeStock(data,together,undefined,c=>choice=c),data);
  assert.ok(!choice.restored);
  assert.equal(total(reload(choice.separate)),600);
  assert.equal(choice.separate.expenses.some(e=>e.pendingReceipt),false);
  changeStock(data,s=>receive(s,id,2,undefined,'2026-03-04'),undefined,c=>choice=c);
  assert.equal(choice.alternatives.length,2);
  for (const option of choice.alternatives) {
    const first=reload(option.restore());
    assert.equal(first.shopping[0].amount,option.receipt.amount);
    const second=reload(changeStock(first,s=>receive(s,id,2,undefined,'2026-03-04')));
    assert.equal(total(second),300);
    assert.equal(new Set(second.shopping.map(r=>r.purchaseGroupId)).size,2);
  }
});

const {changeJournal}=require('../src/garage/accounting');
const {saveVehicle,saveEntry,removeEntry,savePlan}=require('../src/garage/model');
const {overview}=require('../src/garage/overview');
const {calculateYearlyStatistics}=require('../src/finance/statistics');
function journalFixture() {
  let d=changeJournal(empty,g=>saveVehicle(g,{id:'car',name:'Opel',km:140000,asOf:'2025-03-01',archived:false}));
  d=changeJournal(d,g=>saveVehicle(g,{id:'home',name:'Otthon',kind:'general',archived:false}));
  const plan={id:'belt',title:'Vezérléscsere',vehicleId:'car',everyKm:60000,warnKm:5000,warnDays:7,enabled:true,archived:false};
  d=changeJournal(d,g=>savePlan(g,plan));
  d=changeJournal(d,g=>savePlan(g,{...plan,vehicleId:'home',id:'filter',title:'Szűrőcsere',everyKm:undefined,firstDue:'2062-02-28'}));
  const row={vehicleId:'car',id:'last',title:'Csere',planId:'belt',km:85000,date:'2023-02-01',cost:4000,booked:true};
  d=changeJournal(d,g=>saveEntry(g,row));
  return changeJournal(d,g=>saveEntry(g,{...row,id:'older',date:'',km:50000,booked:false}));
}
test('Napló: az előzmény, a terv és egyetlen kiadás együtt jár a v11 mentésben',()=>{
  assert.equal(payload(empty).version,10);
  const original=journalFixture();
  assert.equal(payload(original).version,11);
  let d=reload(original);
  assert.deepEqual(json(d.home),json(original.home));
  const view=overview(d.home.garage,'2025-03-01');
  assert.equal(view.attention.length,1);
  assert.match(view.attention[0].detail,/145 000 km.*5 000 km hátra/);
  assert.match(view.attention[0].detail,/2023-02-01.*85 000 km/);
  assert.deepEqual([...view.months.keys()],['2062-02']);
  const entry=d.home.garage.entries.find(e=>e.id==='last');
  d=reload(changeJournal(d,g=>saveEntry(g,{...entry,date:'2023-03-02',cost:5100})));
  assert.equal(d.expenses.length,1);
  assert.equal(d.expenses[0].purchasedAt,'2023-03-02');
  assert.equal(calculateYearlyStatistics([],d.expenses,[],'dueDate',new Date(2023,6,1))[0].paidTotal,5100);
  d=reload(changeJournal(d,g=>saveEntry(g,{...entry,booked:false})));
  assert.equal(d.expenses.length,0);
  assert.equal(overview(d.home.garage,'2025-03-01').months.get('2023-02')[0].id,'last');
  d=reload(changeJournal(original,g=>removeEntry(g,'last')));
  assert.equal(d.expenses.length,0);
  assert.match(overview(d.home.garage,'2025-03-01').attention[0].detail,/110 000 km/);
});
test('Napló: 25 évnél régebbi kiadás és távoli terv is megmarad, nincs üres év a kimutatásban',()=>{
  const topic={id:'a',kind:'general',name:'Kert',archived:false};
  let d=changeJournal(empty,g=>saveVehicle(g,topic));
  for (const date of ['1900-01-01','1995-03-20']) {
    d=changeJournal(d,g=>saveEntry(g,{id:'j'+date,title:'Metszés',vehicleId:'a',date,cost:1200,booked:true}));
  }
  d=reload(changeJournal(d,g=>savePlan(g,{id:'p',vehicleId:'a',title:'Terv',firstDue:'9999-12-31',
    warnDays:1,warnKm:0,enabled:false,archived:false})));
  assert.deepEqual(calculateYearlyStatistics([],d.expenses,[],'dueDate',new Date(2026,1,1))
    .map(r=>[r.year,r.paidTotal]),[[1995,1200],[1900,1200]]);
  assert.equal(overview(d.home.garage,'2026-03-01').months.get('9999-12')[0].id,'p');
});
test('Napló: hibás verziót, óraállást, kapcsolatot, eltérő vagy hiányzó kiadást elutasít',()=>{
  const d=journalFixture();
  for (const corrupt of [
    b=>b.version=10,b=>delete b.home.garage,b=>b.expenses[0].amount++,b=>b.expenses.pop(),
    b=>b.home.garage.entries.push(b.home.garage.entries[0]),b=>b.home.garage.entries[0].km=-1,
    b=>b.home.garage.entries[0].planId='filter',b=>b.home.garage.plans[0].firstDue='2062-02-30',
    b=>b.home.garage.entries[0].id='filter',
  ]) {
    const b=payload(d);
    corrupt(b);
    assert.throws(()=>api.parseBackup(b,settings,empty));
  }
  assert.deepEqual(api.parseBackup([task],settings,d).home.garage,d.home.garage);
});

test('Ékezetfüggetlen keresés és garanciaindex',()=>{
  assert.equal(plain('  ŐRÜLT ütvefúró '),'orult utvefuro');
  const docs=fresh().home.documents;
  assert.deepEqual(indexAssetDates(docs).get('b'),getAssetDates(docs,'b'));
});

test('Megosztás nem igazol külső mentést, sikertelen megerősítés nem halaszt',async()=>{
  const stamp='2026-01-01T00:00:00Z';
  let confirmed=null;
  assert.ok(needsExternalCopy(confirmed));
  await assert.rejects(confirmExternalCopy(stamp,async()=>{throw Error('megszakítva')}));
  assert.ok(needsExternalCopy(confirmed));
  confirmed=await confirmExternalCopy(stamp,async()=>{});
  assert.equal(needsExternalCopy(confirmed,Date.parse(stamp)+89*86400000),false);
  assert.equal(needsExternalCopy(confirmed,Date.parse(stamp)+90*86400000),true);
  assert.ok(alreadyBackedUp('a','a',true,true));
  for (const args of [['b','a',true,true],['a','a',false,true],['a','a',true,false],[null,null,true,true]])
    assert.ok(!alreadyBackedUp(...args));
});

test('v9 teljes import: megszakításkor az eredeti adat, siker után az előző v10 másolat tölthető vissza',async()=>{
  const {createLedgerStorage,readLedgerStorage}=require('../src/home/persistLedger');
  const {createStorage}=require('../src/home/storage');
  const disk=new Map();
  let fail=false;
  const store={
    async getItem(k){return disk.get(k)??null}, async setItem(k,v){if(fail) throw Error('áramszünet');disk.set(k,v)},
    async multiGet(keys){return keys.map(k=>[k,disk.get(k)??null])},
    async multiSet(entries){entries.forEach(([k,v])=>disk.set(k,v))},async multiRemove(keys){keys.forEach(k=>disk.delete(k))},
  };
  const db=createStorage(store), writer=createLedgerStorage(db.multiSet);
  const data=fresh(), check=value=>api.parseBackup(value,settings,data);
  await writer.write(data,true);
  assert.throws(()=>recoveryEntry(payload(data),check,10));
  assert.throws(()=>recoveryEntry({...payload(data),home:null},check,20000000));
  const entry=recoveryEntry(payload(data),check,20000000);
  const older=payload(empty);
  older.version=9;
  delete older.home;
  const parsed=check(older);
  const next={home:parsed.home,shopping:parsed.shoppingList,expenses:parsed.expenses};
  fail=true;
  await assert.rejects(writer.write(next,true,[entry]));
  assert.equal((await readLedgerStorage(createStorage(store))).home.stock.items.length,2);
  fail=false;
  await writer.write(next,true,[entry]);
  const reopened=createStorage(store);
  assert.equal((await readLedgerStorage(reopened)).home.stock.items.length,0);
  assert.ok(await reopened.hasItem(beforeRestoreKey));
  assert.deepEqual(json(check(JSON.parse(await reopened.getItem(beforeRestoreKey))).home),json(data.home));
});
test('30,32 – v10 visszaállítás, helyi értesítések kihagyása és összekapcsolt költések',()=>{
  const data=fresh(), saved=payload(data);
  assert.equal(saved.version,10);
  assert.ok(!JSON.stringify(saved).includes('local-id'));
  const restored=api.parseBackup(saved,settings,empty);
  assert.deepEqual(json(restored.home),saved.home);
  assert.deepEqual(json(restored.expenses),saved.expenses);
  assert.deepEqual(json(restored.shoppingList),saved.shoppingList);
  assert.equal(restored.tasks[0].recurrence,'havi');
  assert.equal(restored.settings.paymentSummaryEnabled,false);
  assert.equal(getAssetDates(restored.home.documents,'b').warrantyEnd,'2028-01-01');
});

test('20–24,28 – közös könyvelés, dátumjavítás, visszavonás, archiválás',()=>{
  let data=fresh();
  const id=data.shopping[0].id;
  const groups=api.buildShoppingPurchaseGroups(data.shopping);
  assert.equal(groups[0].totalAmount,400);
  const linked=new Set(data.expenses.map(e=>e.shoppingPurchaseGroupId));
  assert.equal(groups.filter(g=>!linked.has(g.id)).length,0);
  data=changeStock(data,s=>syncShoppingDetails({...s,shopping:s.shopping.map(i=>({...i,purchasedOn:'2026-02-03',amount:500}))}));
  assert.equal(data.expenses.at(-1).purchasedAt,'2026-02-03');
  api.parseBackup(payload(data),settings,empty);
  data=changeStock(data,s=>undoShopping(s,id));
  assert.equal(data.expenses.at(-1).shoppingPurchaseGroupId,undefined);
  assert.equal(data.home.stock.items.find(i=>i.id==='a').quantity,1);
  data=changeStock(data,s=>archiveItem(s,'b',true));
  assert.ok(data.home.documents.deadlines.filter(d=>d.itemId==='b').every(d=>d.archived));
  const warranty=data.home.documents.deadlines.find(d=>d.link==='warranty');
  assert.throws(()=>changeDeadline(data,b=>({...b,state:saveDeadline(b.state,
    {...warranty,archived:false,archivedByItem:undefined})})),/állítsd vissza/);
  data=changeStock(data,s=>archiveItem(s,'b',false));
  assert.ok(data.home.documents.deadlines.filter(d=>d.itemId==='b').every(d=>!d.archived));
  api.parseBackup(payload(data),settings,empty);
});

test('31 – sérült importok nem változtatják meg az élő adatokat',()=>{
  const data=fresh(), before=json(data);
  const faults=[
    p=>delete p.home, p=>delete p.shoppingList[0].id, p=>p.tasks.push(p.tasks[0]),
    p=>p.tasks[0].parentTaskId='missing', p=>p.expenses.push(p.expenses[0]),
    p=>p.expenses.at(-1).shoppingPurchaseGroupId='other', p=>p.expenses[0].amount++,
    p=>p.home.stock.movements.splice(0,1),p=>p.home.stock.items[0].quantity=-1,
    p=>p.shoppingList[0].stockQuantity++, p=>p.shoppingList[0].procurementId='missing',
    p=>p.home.alerts.time='28:90', p=>p.version=11, p=>p.settings.paymentSummaryEnabled=123,
  ];
  for(const damage of faults){
    const bad=payload(data);
    damage(bad);
    assert.throws(()=>api.parseBackup(bad,settings,data),undefined,String(damage));
    assert.deepEqual(json(data),before);
  }
});
