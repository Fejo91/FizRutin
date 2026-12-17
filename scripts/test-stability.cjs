require('./register-ts.cjs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {isValidDateKey,parseMonthDay,parseIsoDateStrict,validTimestamp}=require('../src/dates');
const {assertTaskLinks,yearProblem,repairYear}=require('../src/finance/taskValidation');
const {backupError}=require('../src/backupErrors');
const {editShopping}=require('../src/home/shoppingEdit');
const {emptyHome,validateHome,changeStock}=require('../src/home/ledger');
const {completeShopping,saveItem}=require('../src/home/stock');
const {createStorage}=require('../src/home/storage');
const api=require('./load-app-logic.cjs')(['parseBackup','normalizeImportedTask','normalizeImportedExpense','normalizeShoppingItem','createBackupPayload'],{emptyHome,validateHome});
const settings={visibilityModeAfterPaid:'hideUntilNext',statisticsBasis:'dueDate',showBackgroundSectionExpanded:false,shoppingActive:true};
const empty={home:emptyHome(),expenses:[],shopping:[]};
const task={id:'a',title:'Havi',dueYear:2026,dueMonth:0,dueDay:15,recurrence:'havi',paid:false};
const purchase={id:'q',title:'Alma',completed:true,purchasedOn:'2024-12-01',purchaseGroupId:'g'};
const expense={id:'e',merchant:'Bolt',amount:1200,purchasedAt:purchase.purchasedOn,shoppingPurchaseGroupId:'g'};
const older={version:9,settings,tasks:[task],expenses:[expense],shoppingList:[purchase]};
const read=payload=>api.parseBackup(payload,settings,empty);
const norm=api.normalizeImportedTask;
test('Bevitel, betöltés és import közös dátumhatárai',()=>{
  assert.throws(()=>read({...older,tasks:[task,{...task,id:'bad',dueYear:1026}]}),/2\. tétel: Hibás dátum.*1900.*9999/);
  for(const date of ['0000-01-01','0206-12-17','1026-01-15','1899-12-31','10000-01-01','1900-02-29','2027-02-29','2024-04-31']) {
    assert.equal(parseMonthDay(date),null,date);
    assert.equal(isValidDateKey(date),false);
    assert.equal(parseIsoDateStrict(date),null);
    assert.equal(api.normalizeImportedExpense({...expense,purchasedAt:date}),null);
    assert.equal(api.normalizeShoppingItem({...purchase,purchasedOn:date}),null);
    assert.equal(norm({...task,coverageStartDate:date,coverageEndDate:'9999-12-31'}),null);
    assert.equal(validTimestamp(date+'T00:00:00Z'),false);
  }
  for(const date of ['1900-01-01','2000-02-29','2028-02-29','9999-12-31']) {
    const t={...task,...parseMonthDay(date)};
    assert.ok(isValidDateKey(date) && parseIsoDateStrict(date));
    assert.deepEqual(norm(t),norm(JSON.parse(JSON.stringify(norm(t)))));
    assert.equal(norm(t).dueYear,+date.slice(0,4));
  }
  for(const date of ['1026','1899-12','2024-00','10000','2024-01-00'])assert.equal(parseMonthDay(date),null);
  for(const bad of [{dueDay:29,dueMonth:1},{dueYear:1026},{endDueYear:10000,endDueMonth:4},
    {endDueDay:31,endDueMonth:3},{endDueDay:2,endDueMonth:0},{dueMonth:null},
    {coverageStartDate:'2026-03-04',coverageEndDate:'2026-01-02'}, {paidAmounts:{'1899-01-15':1200}},
    {paidAtByOccurrence:{'2026-01-15':'2026-02-30T00:00:00Z'}}]) assert.equal(norm({...task,...bad}),null,JSON.stringify(bad));
});
test('Régi 31-i havi befizetés rövid hónapban egyértelműen javítható, az ütközés nem',()=>{
  const input={...task,dueDay:31,paidByOccurrence:{'2026-02-31':true},paidAmounts:{'2026-02-31':1000}};
  const fixed=norm(input);
  assert.deepEqual(fixed.paidAmounts,{'2026-02-28':1000});
  assert.deepEqual(input.paidAmounts,{'2026-02-31':1000});
  assert.equal(norm({...input,paidAmounts:{...input.paidAmounts,'2026-02-28':400}}),null);
});
test('v1–v9: a szülő és a nyugta nem veszhet el normalizáláskor; v9 → v10 → v11 → vissza',()=>{
  const child={...task,id:'child',parentTaskId:'a'};
  for(let version=1;version<=9;version++) {
    assert.throws(()=>read({...older,version,tasks:[child]}),/szülő/);
    assert.throws(()=>read({...older,version,shoppingList:[]}),/gyűjtő/);
    assert.throws(()=>read({...older,version,tasks:[task,child,{...child,id:'x',parentTaskId:'child'}]}),/szülő/);
  }
  const parsed=read({...older,tasks:[task,child]});
  const exportOf=home=>JSON.parse(JSON.stringify(api.createBackupPayload(parsed.tasks,parsed.expenses,parsed.shoppingList,parsed.settings,home)));
  const v10=exportOf(parsed.home);
  assert.equal(v10.version,10);
  const v11=exportOf({...read(v10).home,garage:{vehicles:[],plans:[],entries:[]}});
  assert.equal(v11.version,11);
  for(const b of [v10,v11]){
    const again=read(b);
    assertTaskLinks(again.tasks);
    assert.equal(again.tasks[1].parentTaskId,'a');
    assert.equal(again.expenses[0].shoppingPurchaseGroupId,again.shoppingList[0].purchaseGroupId);
    assert.deepEqual(again.tasks,parsed.tasks);
  }
});
test('Célzott évjavítás: mentett előzmény, eredeti példány és hibás javítás visszautasítása',async()=>{
  const broken={...task,dueYear:1026,paidAmounts:{'1026-01-15':300},paidByMonth:{'1026-01':true},
    billingPeriodLabel:'Elszámolási időszak: 1026. január – 2026. február',note:'1026'};
  const rows=[broken,{...task,id:'b'}];
  const raw=JSON.stringify(rows);
  const issue=yearProblem(rows,norm);
  assert.equal(issue.year,1026);
  assert.equal(yearProblem([broken,broken],norm),undefined);
  assert.throws(()=>repairYear(raw,issue,1899,norm));
  const result=repairYear(raw,issue,2026,norm);
  assert.equal(JSON.parse(result)[0].billingPeriodLabel,undefined);
  assert.equal(JSON.parse(result)[0].note,'1026');
  assert.deepEqual(JSON.parse(result)[1],rows[1]);
  assert.equal(read(JSON.parse(result)).tasks[0].paidAmounts['2026-01-15'],300);
  const clash=JSON.stringify([{...broken,paidAmounts:{'1026-01-15':300,'2026-01-15':100}}]);
  assert.throws(()=>repairYear(clash,issue,2026,norm),/ütközik/);
  const map=new Map(), key='@fizrutin/tasks',backup='@fizrutin/year-repair-z';
  let fail=false;
  const store={getItem:async k=>map.get(k)??null,setItem:async(k,v)=>{if(fail)throw Error('SQLITE_FULL');map.set(k,v)},
    multiGet:async keys=>keys.map(k=>[k,map.get(k)??null]),multiSet:async rows=>rows.forEach(([k,v])=>map.set(k,v)),
    multiRemove:async keys=>keys.forEach(k=>map.delete(k)),removeItem:async k=>map.delete(k)};
  const db=createStorage(store);
  await db.setItem(key,raw);
  fail=true;
  await assert.rejects(db.multiSet([[backup,raw],[key,result]]));
  assert.equal(await db.getItem(key),raw);
  fail=false;
  await db.multiSet([[backup,raw],[key,result]]);
  assert.deepEqual(await createStorage(store).getItems([key,backup]),[result,raw]);
});
test('Mentési hibák: sérült JSON, tárhelyhiány, méretkorlát és nem támogatott verzió',()=>{
  assert.match(backupError(Error('SQLITE_FULL')),/tárhely/);
  assert.match(backupError(new SyntaxError()),/JSON/);
  assert.match(backupError(new RangeError()),/túl nagy/);
  assert.throws(()=>read({...older,version:12}),/verzió/);
  assert.throws(()=>read({...older,version:13}),/újabb/);
});
const fields={title:'Átnevezve',quantity:'',note:'',category:'egyéb',amount:400,date:'2025-01-02'};
test('Kézi sor átnevezése nem olvas készletmozgást, az elavult szerkesztés nem ír felül',()=>{
  const current={id:'q',title:'Régi',completed:false};
  let reads=0;
  const movements=new Proxy(new Array(30000).fill({kind:'Felhasználás'}),{
    get(target,k){if(typeof k==='string' && /^\d+$/.test(k))reads++;return target[k]}
  });
  const base={shopping:[current],stock:{...empty.home.stock,movements}};
  const result=editShopping(base,current,fields);
  assert.equal(result.shopping[0].title,fields.title);
  assert.equal(result.stock,base.stock);
  assert.equal(reads,0);
  assert.throws(()=>editShopping(result,current,fields),/megváltozott/);
});
test('A kézi sor mellett a közös gyűjtő bevételezése is dátumot vált; átnevezéskor nem',()=>{
  const row={...purchase,completed:false,purchasedOn:undefined,purchaseGroupId:undefined};
  let d=changeStock({...empty,shopping:[row]},s=>saveItem(s,{title:'Minta',quantity:1,minimum:1,target:3,autoList:true},'a'));
  d=changeStock(d,s=>completeShopping(s,d.shopping.map(i=>i.id),'2024-12-01','g'));
  d={...d,expenses:[expense]};
  const edited=changeStock(d,s=>editShopping(s,s.shopping.find(i=>i.id==='q'),fields));
  assert.equal(edited.expenses[0].purchasedAt,fields.date);
  assert.equal(edited.home.stock.items[0].lastPurchaseDate,fields.date);
  const priced=changeStock(edited,s=>editShopping(s,s.shopping.find(i=>i.procurementId),fields));
  assert.equal(priced.home.stock.items[0].lastUnitPrice,200);
  const renamed=changeStock(priced,s=>editShopping(s,s.shopping.find(i=>i.procurementId),{...fields,title:'Új cím'}));
  assert.equal(priced.home.stock.movements,renamed.home.stock.movements);
  validateHome(renamed.home,renamed.shopping,renamed.expenses);
});
