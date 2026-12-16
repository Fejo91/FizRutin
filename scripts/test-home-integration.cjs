require('./register-ts.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const {test} = require('node:test');
const {emptyHome, changeStock, changeDeadline, validateHome} = require('../src/home/ledger');
const {completeShopping, saveItem, archiveItem, undoShopping, syncShoppingDetails} = require('../src/home/stock');
const {saveRenewal, newDeadline, saveDeadline, getAssetDates} = require('../src/home/deadlines');

// Az App.tsx tényleges, UI-tól független függvényeit futtatjuk. A képernyőket,
// natív csomagokat és mellékhatásaikat nem kell Node alatt imitálni.
const file = fs.readFileSync(require.resolve('../App.tsx'),'utf8');
const source = ts.createSourceFile('App.tsx',file,ts.ScriptTarget.Latest,true);
const body = source.statements.filter(node =>
  (ts.isFunctionDeclaration(node) && !['App','RootApp'].includes(node.name?.text))
  || (ts.isVariableStatement(node) && /^(let (taskStatusSnapshot|cached)|const (months|monthFromLabels) )/.test(node.getText()))
).map(n=>n.getText()).join('\n');
const selfTests = ['CoverageAllocation','MonthlyBillSummary','PaymentRecurrence','ShoppingPurchase','ReceiptParser'].map(k=>'run'+k+'SelfTests');
const names = [...selfTests,'parseBackup','createBackupPayload','buildShoppingPurchaseGroups','normalizeTasks'];
const code = ts.transpileModule(body+'\nreturn {'+names.join(',')+'};',
  {fileName:'App.tsx',compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const api = new Function('validateHome','emptyHome',code)(validateHome,emptyHome);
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
