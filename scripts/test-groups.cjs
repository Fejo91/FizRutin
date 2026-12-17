require('./register-ts.cjs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {emptyHome,changeStock,validateHome}=require('../src/home/ledger');
const {saveItem,requestAction,receive,archiveItem}=require('../src/home/stock');
const {saveGroup,removeGroup,groupIndex,groupSummary}=require('../src/home/groups');
const {openReserve,undoReserve,commitGroup,stockStep}=require('../src/home/groupActions');
const {changeJournal}=require('../src/garage/accounting');
const {savePlan,saveVehicle,serviceDues}=require('../src/garage/model');
const {dayKey}=require('../src/home/types');
const {createStorage}=require('../src/home/storage');
const {createLedgerStorage,readLedgerStorage,keys}=require('../src/home/persistLedger');
const {prepareRecovery,readRecovery}=require('../src/home/backupFiles');
const {readBackupJSON,streamBackup}=require('../src/home/backupStream');
const api=require('./load-app-logic.cjs')(['parseBackup','createBackupPayload'],{emptyHome,validateHome});
const settings={visibilityModeAfterPaid:'hideUntilNext',statisticsBasis:'dueDate',showBackgroundSectionExpanded:false,shoppingActive:true};
const empty={home:emptyHome(),shopping:[],expenses:[]};
const plain=v=>JSON.parse(JSON.stringify(v));
const payload=d=>api.createBackupPayload([],d.expenses,d.shopping,settings,d.home);
const parse=b=>api.parseBackup(b,settings,empty);
const valid=d=>validateHome(plain(d.home),d.shopping,d.expenses);
const topic={id:'topic',name:'Ápolás',kind:'general',archived:false};
const plan={id:'plan',vehicleId:'topic',title:'Fogkefecsere',everyMonths:3,warnDays:7,warnKm:0,enabled:true,archived:false};
const group={id:'a',name:'Fogszabályzó és ápolás',note:'Fürdőszoba',icon:'tooth-outline',color:'mint',favorite:true,
  members:[{itemId:'brush',planId:plan.id}],topicId:topic.id};
const other={...group,id:'b',name:'Utazás',members:[{itemId:'brush'}],topicId:undefined};
const action={itemId:'brush',groupId:'a',amount:1};
const base=(extra={})=>changeStock(empty,s=>saveItem(s,{title:'Ultra soft fogkefe',category:'Szájápolás',
  quantity:1,minimum:0,target:1,autoList:true,...extra},'brush'));
const data=(extra={})=>saveGroup(saveGroup(changeJournal(base(extra),g=>savePlan(saveVehicle(g,topic),plan)),group),other);
function summary(d,id='a'){
  return groupSummary(d.home.groups.find(g=>g.id===id),groupIndex(d.home.stock,d.home.garage,dayKey()));
}

test('Csoportos bontás: két nézet, közös készlet, közös igény, következő csere, dupla érintés és egyben visszavonás',()=>{
  const before=data(), result=openReserve(before,action);
  let live=before;
  const apply=()=>commitGroup(live,before,result.after,next=>live=next);
  assert.ok(apply());
  assert.throws(apply,/közben/);
  valid(live);
  assert.equal(summary(live).members[0].item,summary(live,'b').members[0].item);
  assert.equal(summary(live,'b').empty,1);
  assert.equal(summary(live).needed,1);
  assert.equal(live.shopping.length,1);
  assert.equal(live.home.stock.requests.length,1);
  assert.equal(live.home.garage.entries.length,1);
  assert.ok(summary(live).deadlines[0].dueDate>dayKey());
  assert.throws(()=>openReserve(live,action),/Nincs ennyi/);
  const undone=undoReserve(live,result);
  valid(undone);
  assert.equal(undone.home.stock.items[0].quantity,1);
  assert.equal(undone.home.stock.movements[0].undoOf,result.movementId);
  assert.equal(undone.home.garage,before.home.garage);
  assert.equal(undone.shopping,before.shopping);
  assert.equal(undone.home.stock.requests.length,0);
  assert.throws(()=>undoReserve(undone,result),/Közben/);
  const removed=removeGroup(live,live.home.groups.find(g=>g.id==='a'));
  valid(removed);
  assert.equal(removed.home.groups.length,1);
  assert.equal(live.home.stock,removed.home.stock);
  assert.equal(live.home.garage,removed.home.garage);
  assert.throws(()=>undoReserve(removed,result),/Közben/);
});

test('30 db-os kiszerelés: fogyás, rendelés, részátvétel, bontás és bevételezés dupla könyvelés nélkül',()=>{
  let live=data({title:'Tabletta',quantity:8,minimum:7,target:30,packSize:30});
  const use={...action,groupId:'b'};
  live=openReserve(live,use).after;
  assert.equal(live.shopping[0].stockQuantity,30);
  const requestId=live.shopping[0].procurementId;
  live=changeStock(live,s=>requestAction(s,requestId,'order'));
  live=openReserve(live,use).after;
  assert.equal(live.shopping.length,0);
  assert.equal(summary(live).ordered,1);
  assert.equal(summary(live).needed,0);
  live=changeStock(live,s=>receive(s,requestId,10,700,dayKey()));
  assert.equal(summary(live).members[0].pending[0].status,'Részben átvéve');
  live=changeStock(live,s=>receive(s,requestId,20,1400,dayKey()));
  assert.equal(summary(live).members[0].item.quantity,36);
  const used=openReserve(live,action).after;
  assert.equal(used.expenses.length,0);
  assert.equal(used.shopping.filter(s=>s.completed).reduce((a,r)=>a+r.amount,0),2100);
  assert.equal(used.home.garage.entries.length,1);
  const plus=changeStock(used,s=>stockStep(s,s.stock.items[0],'unit'));
  const pack=changeStock(plus,s=>stockStep(s,s.stock.items[0],'pack'));
  assert.equal(plus.home.stock.items[0].quantity,36);
  assert.equal(pack.home.stock.items[0].quantity,66);
  assert.equal(pack.home.stock.movements[0].change,30);
  valid(pack);
});

test('Visszavonás: előző egyedi listaár, jegyzet és aktív igény sértetlen; archivált tag vagy terv nem fogyaszt',()=>{
  let before=data({quantity:1,minimum:2,target:4});
  before={...before,shopping:before.shopping.map(r=>({...r,amount:400,note:'dm'}))};
  const action1=openReserve(before,action);
  const undo=undoReserve(action1.after,action1);
  assert.deepEqual(undo.shopping,before.shopping);
  assert.deepEqual(undo.home.stock.requests,before.home.stock.requests);
  valid(undo);
  const closed=changeJournal(before,g=>savePlan(g,{...plan,archived:true}));
  assert.throws(()=>openReserve(closed,action),/archivált/);
  const archived=changeStock(data(),s=>archiveItem(s,'brush',true));
  assert.throws(()=>openReserve(archived,action),/aktív/);
  valid(archived);
  assert.equal(archived.home.stock.items[0].quantity,1);
  assert.equal(closed.home.garage.entries.length,0);
  assert.equal(closed.home.stock,before.home.stock);
});

test('Kilométeres csere: hiányzó óraálláskor minden változatlan, jó leolvasással az óra és a terv is visszavonható',()=>{
  const vehicle={...topic,kind:'vehicle',km:84000,asOf:dayKey()};
  const g=changeJournal(base(),garage=>savePlan(saveVehicle(garage,vehicle),{...plan,everyKm:60000,everyMonths:undefined}));
  const current=saveGroup(g,group);
  assert.throws(()=>openReserve(current,action),/óraállás/);
  assert.equal(current.home.stock.items[0].quantity,1);
  const a=openReserve(current,{...action,km:85000});
  valid(a.after);
  assert.equal(serviceDues(a.after.home.garage,dayKey())[0].dueKm,145000);
  assert.equal(undoReserve(a.after,a).home.garage.vehicles[0].km,84000);
});

test('Csoportos v12 JSON, stream, import előtti másolat, hibás kapcsolatok, napló nélkül és naplóval',async()=>{
  for (const original of [saveGroup(base(),other),openReserve(data(),action).after]) {
    const b=payload(original);
    assert.equal(b.version,12);
    const blocks=[];
    const n=await streamBackup(b,{write:c=>blocks.push(c)});
    const bytes=Buffer.concat(blocks);
    let at=0;
    const saved=await readBackupJSON(n,size=>bytes.subarray(at,(at+=size)));
    const copy=parse(saved);
    assert.deepEqual(copy.home,plain(original.home));
    const [,raw]=await prepareRecovery(b,parse);
    assert.deepEqual(parse(await readRecovery(raw,()=>assert.fail())).home,copy.home);
    assert.throws(()=>parse({...saved,version:11}),/verzió/);
    assert.throws(()=>parse({...saved,hasJournal:!saved.hasJournal}),/napló tartalma/);
    if (saved.home.garage) assert.throws(()=>parse({...saved,home:{...saved.home,garage:undefined}}),/napló tartalma/);
    for(const bad of [null,[other,other],[{...other,members:[{itemId:'?' }]}],
      [{...other,members:[...other.members,...other.members]}],[{...other,icon:'__proto__'}],
      [{...other,topicId:'?' }],[{...other,members:group.members}]]) {
      assert.throws(()=>parse({...saved,home:{...saved.home,groups:bad}}));
    }
  }
});

test('Lapozott helyi állapot és ujjlenyomat: csoportmentés, megszakítás, bontás, visszavonás, újraolvasás',async()=>{
  const disk=new Map();
  let fail=false;
  const store={
    async getItem(k){return disk.get(k)??null;},
    async setItem(k,v){if(fail)throw Error('SQLITE_FULL'); disk.set(k,v);},
    async multiGet(keys){return keys.map(k=>[k,disk.get(k)??null]);},
    async multiSet(rows){rows.forEach(([k,v])=>disk.set(k,v));},
    async multiRemove(keys){keys.forEach(k=>disk.delete(k));},
  };
  const db=createStorage(store);
  const writer=createLedgerStorage(db.multiSet);
  async function check(expected) {
    const saved=await readLedgerStorage(createStorage(store));
    assert.deepEqual(saved.home,plain(expected.home));
    assert.deepEqual(JSON.parse(saved.rawShopping),plain(expected.shopping));
    validateHome(saved.home,JSON.parse(saved.rawShopping),JSON.parse(saved.rawExpenses));
  }
  const original=data();
  await writer.write(original,true);
  await check(original);
  const mark=await db.fingerprint(Object.values(keys));
  const updated=saveGroup(original,{...other,favorite:false},original.home.groups[0]);
  await writer.write(updated,true);
  assert.notEqual(mark,await db.fingerprint(Object.values(keys)));
  const action1=openReserve(updated,action);
  fail=true;
  await assert.rejects(writer.write(action1.after,true));
  await check(updated);
  fail=false;
  await writer.write(action1.after,true);
  await check(action1.after);
  const undone=undoReserve(action1.after,action1);
  await writer.write(undone,true);
  await check(undone);
  const noGroups=undone.home.groups.reduce((l,g)=>removeGroup(l,g),undone);
  await writer.write(noGroups,true);
  await check(noGroups);
  assert.equal(payload(noGroups).version,11);
});
