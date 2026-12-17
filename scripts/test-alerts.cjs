require('./register-ts.cjs');
const assert = require('node:assert/strict');
const test = require('node:test');
const {emptyDeadlines, newDeadline, saveRenewal} = require('../src/home/deadlines.ts');
const {emptyStock} = require('../src/home/stockModel.ts');
const {budapestTime, syncAlerts, channelId, homeNotificationTarget} = require('../src/home/alerts.ts');
const {taskChannel, taskNotices, scheduleLimit} = require('../src/notifications/taskNotices.ts');
const {shoppingId, syncShoppingState} = require('../src/notifications/shoppingState.ts');
const {journalChannel} = require('../src/garage/notices.ts');
const rules = require('./load-app-logic.cjs')(['getOccurrenceRevealDate', 'isAnnualTaskPaidForYear','formatAmount']);

function fixture() {
  const tasks = [];
  const home = {stock:emptyStock(), documents:emptyDeadlines(), alerts:{mode:'immediate', time:'09:00'}};
  const service = {
    access:'ready', receipts:[], journalReceipts:[], scheduled:[], presented:[], budapestDevice:true,
    writes:0, now: Date.parse('2027-12-01T07:59:00Z'),
    async snapshot() { return this; },
    async verify() { return this.scheduled; },
    async schedule(job) {
      if (this.fail?.(job)) throw new Error('Teszt: az ütemezés sikertelen');
      this.writes++;
      const notice = {...job, channel:job.data.taskId ? taskChannel : job.data.kind==='home-journal' ? journalChannel : channelId};
      const key = job.trigger === null ? 'presented' : 'scheduled';
      this[key] = [...this[key].filter(n => n.identifier !== job.identifier), notice];
    },
    async cancel(key) { this.scheduled = this.scheduled.filter(n => n.identifier !== key); },
    async dismiss(key) { this.presented = this.presented.filter(n => n.identifier !== key); },
    async persist(rows) { this.receipts = rows; },
    async persistJournal(rows) { this.journalReceipts = rows; },
  };
  const plan = today => taskNotices(tasks, rules, today, key=>budapestTime(key,'09:00'));
  const sync = () => syncAlerts(home,service,plan,()=>service.now);
  return {home,service,sync,tasks,plan};
}

function low(stock, key, deferredUntil) {
  const row = {id:key, kind:'consumable', title:'Termék ' + key, minimum:2, quantity:2,
    unit:'db', monitor:true, notify:true, cycle:'cycle-' + key};
  stock.items.push(row);
  stock.requests.push({id:'get-' + key, itemId:key, status:deferredUntil ? 'Elhalasztva' : 'Javasolt',
    quantity:3, received:0, automatic:true, deferredUntil});
  return row;
}

test('02, 07, 08 – a budapesti nap és az óraátállítás a telefon zónájától független', () => {
  const utc = (...args) => new Date(budapestTime(...args)).toISOString();
  assert.equal(utc('2026-03-29','02:30'),'2026-03-29T01:30:00.000Z');
  assert.equal(utc('2026-03-29','03:30'),'2026-03-29T01:30:00.000Z');
  assert.equal(utc('2026-10-25','02:30'),'2026-10-25T00:30:00.000Z');
  assert.equal(utc('2026-10-25','03:00'),'2026-10-25T02:00:00.000Z');
  assert.equal(utc('2028-03-01','09:00',1),'2028-02-29T08:00:00.000Z');
  assert.equal(utc('2028-01-02','00:01',2),'2027-12-30T23:01:00.000Z');
  assert.equal(utc('2028-07-14','12:00',180),'2028-01-16T11:00:00.000Z');
});

test('02, 03, 05 – a rendszer valós ütemezésével egyeztet, javít, késői jelzést nem pótol', async () => {
  const {home,service,sync} = fixture();
  const d = newDeadline('Érvényesség','2028-02-29');
  home.documents.deadlines.push(d);
  const other = {identifier:'payments'};
  service.scheduled.push(other);
  await sync();
  assert.equal(service.writes,5);
  assert.equal(service.scheduled[1].trigger,Date.parse('2027-12-01T08:00:00Z'));
  await sync();
  assert.equal(service.writes,5);
  service.scheduled.pop();
  service.scheduled[1].trigger++;
  await sync();
  assert.equal(service.writes,7);
  const delivered = service.scheduled.find(n => n.trigger === Date.parse('2027-12-01T08:00:00Z'));
  await service.cancel(delivered.identifier);
  service.presented.push(delivered);
  service.now += 120000;
  await sync();
  assert.equal(service.writes,7);
  assert.equal(service.presented.length,1);
  d.due = '2028-01-01';
  d.discreet = true;
  await sync();
  assert.equal(service.scheduled.length,5);
  assert.equal(service.presented.length,0);
  assert.ok(service.scheduled.every(n => !JSON.stringify(n).includes(d.title)));
  d.archived = true;
  await sync();
  assert.deepEqual(service.scheduled,[other]);
  d.archived = false;
  await sync();
  home.documents.deadlines = [];
  await sync();
  assert.deepEqual(service.scheduled,[other]);
});

test('04, 34 – megújítás, értesítésből nyitott kártya és idegen adatok szétválasztása', async () => {
  const {home,service,sync} = fixture();
  const d = newDeadline('Teszt','2027-12-05');
  home.documents.deadlines.push(d);
  await sync();
  assert.equal(service.scheduled.length,2);
  const target = homeNotificationTarget(service.scheduled[0].data);
  assert.deepEqual(target,{page:'deadlines',focusId:d.id});
  assert.equal(homeNotificationTarget({kind:'home-deadline'}),null);
  assert.equal(homeNotificationTarget({kind:'payment-summary'}),null);
  assert.equal(homeNotificationTarget(undefined),null);
  home.documents = saveRenewal({state:home.documents,expenses:[]},d.id,{
    id:'new',previousDue:d.due,renewedOn:'2027-12-01',start:'2027-12-01',due:'2029-01-01',booked:false,
  }).state;
  await sync();
  assert.equal(service.scheduled.length,5);
  assert.ok(service.scheduled.every(n => n.trigger >= Date.parse('2028-01-01')));
});

test('09 – hiányzó engedély és letiltott csatorna nem nyugtázza a készletciklust', async () => {
  const {home,service,sync} = fixture();
  home.documents.deadlines.push(newDeadline('Teszt','2028-02-29'));
  low(home.stock,'a');
  for (const access of ['denied','disabled']) {
    service.access = access;
    assert.equal((await sync()).warning,true);
    assert.equal(service.writes,0);
    assert.deepEqual(service.receipts,[]);
  }
  service.access = 'ready';
  assert.equal((await sync()).warning,false);
  assert.equal(service.writes,6);
});

test('11, 12, 13, 34 – azonnali készletjelzés ciklusonként egyszer, összegzés és újraindítás', async () => {
  const {home,service,sync} = fixture();
  const item = low(home.stock,'a');
  service.fail = notice => notice.trigger === null;
  assert.equal((await sync()).warning,true);
  assert.deepEqual(service.receipts,[]);
  service.fail = undefined;
  await sync();
  assert.deepEqual(homeNotificationTarget(service.presented[0].data),{page:'requests',focusId:'get-a'});
  assert.match(service.presented[0].body,/3 db/);
  service.presented = [];
  item.quantity = 1;
  await sync();
  item.quantity = 0;
  await sync();
  assert.equal(service.writes,1);
  low(home.stock,'b');
  await sync();
  assert.equal(service.writes,2);
  assert.equal(service.presented.length,1);
  assert.deepEqual(homeNotificationTarget(service.presented[0].data), {page:'requests',filter:'shortage'});
  item.quantity = 4;
  item.cycle = undefined;
  await sync();
  item.quantity = 2;
  item.cycle = 'next';
  await sync();
  assert.equal(service.writes,3);
  home.alerts.mode = 'off';
  await sync();
  assert.deepEqual(service.presented,[]);
});

test('Elhalasztott beszerzés zárt alkalmazásra ütemezve, a határnap után sem duplázódik', async () => {
  const {home,service,sync} = fixture();
  low(home.stock,'a','2027-12-10');
  low(home.stock,'b','2027-12-10');
  await sync();
  const due = Date.parse('2027-12-10T08:00:00Z');
  assert.equal(service.scheduled[0].trigger,due);
  assert.equal(service.presented.length,0);
  await sync();
  assert.equal(service.writes,1);
  service.scheduled = [];
  await sync();
  assert.equal(service.writes,2);
  service.now = due + 60000;
  service.scheduled = [];
  await sync();
  assert.equal(service.writes,2);
  assert.equal(service.presented.length,0);
});

test('Napi összesítő: ismétlődő Android-jelzés, időzónaváltás és halasztás kezelése', async () => {
  const {home,service,sync} = fixture();
  home.alerts.mode = 'daily';
  low(home.stock,'a','2027-12-31');
  await sync();
  assert.equal(service.scheduled.length,30);
  assert.equal(service.scheduled[0].trigger,Date.parse('2027-12-31T08:00:00Z'));
  service.now = Date.parse('2027-12-31T07:00:00Z');
  await sync();
  assert.equal(service.scheduled.length,1);
  assert.equal(service.scheduled[0].trigger,'09:00');
  service.budapestDevice = false;
  await sync();
  assert.equal(service.scheduled.length,30);
  home.stock.requests[0].ordered = true;
  await sync();
  assert.equal(service.scheduled.length,0);
});

test('A legközelebbi jelzéseket tartja meg, részleges hiba után csak a hiányt pótolja', async () => {
  const {home,service,sync} = fixture();
  for (let i=0; i<260; i++) home.documents.deadlines.push(newDeadline('Teszt '+i,'2028-02-29'));
  service.fail = job => !service.writes && !service.failedOnce && (service.failedOnce = job);
  const first = await sync();
  assert.equal(first.warning,true);
  assert.equal(service.scheduled.length, scheduleLimit - 1);
  assert.match(first.deadlineStatus.get(service.failedOnce.data.focusId).error, /nem igazolta/);
  service.fail = undefined;
  const next = await sync();
  assert.equal(next.warning,true);
  assert.equal(service.writes,scheduleLimit);
  assert.equal(service.scheduled.length,scheduleLimit);
  assert.ok(service.scheduled.every(n => n.trigger === Date.parse('2027-12-01T08:00:00Z')));
});

function payment(id, extra={}) {
  return {id, title:'Teszt '+id, itemType:'payment', dueYear:2028, dueMonth:1, dueDay:29,
    paid:false, predictiveWindowDays:0, amount:1000, ...extra};
}

test('240 vegyes régi ütemezésből csak a legtávolabbit cseréli a holnapi okmányra', async () => {
  const {home,service,tasks,sync} = fixture();
  for (let i=0;i<240;i++) tasks.push(payment(String(i),{
    dueMonth:i===239 ? 9 : 1, itemType:i%2 ? 'reminder':'payment',
  }));
  await sync();
  assert.equal(service.scheduled.length,240);
  assert.equal(service.writes,240);
  // A korábbi alkalmazás nem adott meg stabil Expo-kulcsot.
  for (const n of service.scheduled) n.identifier = 'legacy-' + n.data.taskId;
  const doc = {...newDeadline('Holnapi határidő','2027-12-02'), offsets:[0]};
  home.documents.deadlines.push(doc);
  const report = await sync();
  assert.equal(service.scheduled.length,240);
  assert.equal(service.writes,241);
  assert.equal(service.scheduled.filter(n => n.identifier.startsWith('legacy-')).length,239);
  assert.equal(service.scheduled.some(n => n.identifier==='legacy-239'),false);
  assert.equal(report.deadlineStatus.get(doc.id).next,'2027-12-02 09:00');
  assert.equal(report.deadlineStatus.get(doc.id).error,undefined);
  assert.equal(report.warning,true);
  await sync();
  assert.equal(service.writes,241);
  service.scheduled.pop();
  service.now = Date.parse('2027-12-02T09:10:00Z');
  await sync();
  assert.equal(service.writes,242);
  assert.equal(service.scheduled.length,240);
  assert.equal(service.scheduled.some(n => n.data.taskId==='239'),true);
});

test('Értesítési keret: azonos időpontra az esedékesség megelőzi az előjelzést, a többi csatorna megmarad',async()=>{
  const {home,service,tasks,sync} = fixture();
  service.limit = 2;
  service.scheduled.push({identifier:'other-channel',channel:'private',trigger:service.now+9999});
  const due = {...newDeadline('Lejárat','2027-12-02'),offsets:[0]};
  const preview = {...newDeadline('Távolabbi','2027-12-09'),offsets:[7]};
  home.documents.deadlines.push(preview,due);
  tasks.push(payment('preview',{dueYear:2027,dueMonth:11,dueDay:15,predictiveWindowDays:13}));
  const result = await sync();
  assert.equal(service.scheduled.length, 2);
  assert.equal(service.scheduled[0].identifier,'other-channel');
  assert.equal(service.scheduled[1].data.focusId,due.id);
  assert.equal(result.deadlineStatus.get(preview.id).next,undefined);
  assert.match(result.deadlineStatus.get(preview.id).error,/keret/);
});

test('Nem igazolt ütemezésnél nem állítja, hogy az okmányra be van állítva az értesítés',async()=>{
  const {home,service,sync}=fixture();
  const doc={...newDeadline('Lejárat','2027-12-02'),offsets:[0]};
  home.documents.deadlines.push(doc);
  const schedule = service.schedule;
  service.schedule = async () => {}; // Expo teljesült, a rendszerben mégsem szerepel
  const missing = await sync();
  assert.equal(missing.warning,true);
  assert.match(missing.status,/^0 /);
  assert.equal(missing.deadlineStatus.get(doc.id).next,undefined);
  assert.match(missing.deadlineStatus.get(doc.id).error,/nem igazolta/);
  service.schedule = async function(notice) {
    await schedule.call(this,notice);
    throw new Error('Az Android a kérés tárolása után utasította vissza az ébresztést');
  };
  const partial = await sync();
  assert.equal(partial.deadlineStatus.get(doc.id).next,undefined);
  assert.deepEqual(service.scheduled,[]);
  service.schedule = schedule;
  assert.equal((await sync()).warning,false);
  service.cancel = async()=>{};
  doc.archived = true;
  const stale = await sync();
  assert.equal(stale.warning,true);
  assert.match(stale.deadlineStatus.get(doc.id).error,/törlése/);
});

test('A helyi készletjelzés-napló hibája nem állítja le a fizetést vagy az okmányt',async()=>{
  const {home,service,sync,tasks}=fixture();
  service.receiptsUnavailable=true;
  low(home.stock,'a');
  home.documents.deadlines.push({...newDeadline('Lejárat','2027-12-02'),offsets:[0]});
  tasks.push(payment('x'));
  const result=await sync();
  assert.equal(result.warning,true);
  assert.equal(service.scheduled.length,2);
  assert.deepEqual(service.presented,[]);
  assert.deepEqual(service.receipts,[]);
});

test('Régi és új ütemezésből csak egy marad, rendezéskor a kézbesített jelzés is eltűnik',async()=>{
  const {tasks,service,sync}=fixture();
  tasks.push(payment('x'));
  await sync();
  const first = service.scheduled[0];
  service.scheduled.push({...first,identifier:'legacy'});
  await sync();
  assert.deepEqual(service.scheduled,[first]);
  assert.equal(service.writes,1);
  service.scheduled=[];
  service.presented=[first,{identifier:'summary',data:{kind:'payment-summary'}}];
  service.now=first.trigger+100;
  await sync();
  assert.equal(service.presented.length,2);
  tasks[0].paid=true;
  await sync();
  assert.deepEqual(service.presented.map(n=>n.identifier),['summary']);
});

test('A fizetési és Otthon csatorna engedélye független', async ()=>{
  const {home,service,sync,tasks}=fixture();
  const doc={...newDeadline('Lejárat','2027-12-02'),offsets:[0]};
  home.documents.deadlines.push(doc);
  tasks.push(payment('x'));
  service.taskAccess='disabled';
  await sync();
  assert.deepEqual(service.scheduled.map(n=>n.channel),[channelId]);
  service.taskAccess='ready';
  service.access='disabled';
  const disabled = await sync();
  assert.deepEqual(service.scheduled.map(n=>n.channel),[taskChannel]);
  assert.match(disabled.deadlineStatus.get(doc.id).error,/kapcsolva/);
  service.taskAccess=service.access='denied';
  const denied=await sync();
  assert.deepEqual(service.scheduled,[]);
  assert.match(denied.deadlineStatus.get(doc.id).error,/Engedélyezd/);
});

test('Gördülő ütemezés 12-n túl: évek óta futó napi emlékeztető, heti, hónap vége és törölt nap',async()=>{
  const {service,sync,tasks}=fixture();
  const daily=payment('napi',{itemType:'reminder',recurrence:'napi',dueYear:2000,dueMonth:0,dueDay:1,
    predictiveWindowDays:1, paidByOccurrence:{'2027-12-01':true}, deletedOccurrences:{'2027-12-02':true}});
  tasks.push(daily);
  await sync();
  // A 3-i esedékesség 2-i előjelzése különbözik a törölt 2-i előfordulástól.
  assert.equal(service.scheduled.length,scheduleLimit);
  assert.equal(service.scheduled[0].trigger,budapestTime('2027-12-02','09:00'));
  assert.equal(service.scheduled[0].title,'Újra aktuális');
  assert.equal(service.scheduled[1].title,'Ma esedékes');
  assert.equal(new Set(service.scheduled.map(n=>n.trigger)).size,scheduleLimit);
  service.now = Date.parse('2027-12-18T07:00:00Z');
  service.scheduled = service.scheduled.filter(n => n.trigger >= service.now);
  await sync();
  assert.equal(service.writes, scheduleLimit+16);
  tasks.splice(0,1,
    payment('heti',{itemType:'reminder',recurrence:'heti', dueYear:2027,dueMonth:11,dueDay:19}),
    payment('havi',{recurrence:'havi',dueYear:2027,dueMonth:11,dueDay:31,
      deletedOccurrences:{'2028-01-31':true},paidByMonth:{'2028-03':true}}));
  await sync();
  const weekly=service.scheduled.filter(n=>n.data.taskId==='heti');
  const monthly=service.scheduled.filter(n=>n.data.taskId==='havi');
  assert.ok(weekly.length>52);
  assert.ok(weekly.every(n=>new Date(n.trigger).getUTCDay()===0));
  assert.deepEqual(monthly.slice(0,3).map(n=>n.trigger),
    ['2027-12-31','2028-02-29','2028-04-30'].map(day=>budapestTime(day,'09:00')));
});

test('Szülő, időszakos gyermek, éves előrefizetés, késői kezdés és egyedi előjelzés',async()=>{
  const {tasks,service,sync}=fixture();
  const root=payment('root',{recurrence:'havi',endDueMonth:3,endDueYear:2028});
  const child=payment('child',{dueDay:1,parentTaskId:root.id,endDueMonth:2,endDueYear:2028,
    monthlyAmount:500,paidByMonth:{'2028-02':true}});
  tasks.push(root,child,payment('annual',{recurrence:'éves',paidByMonth:{'2028-01':true},
    predictiveWindowDays:undefined,annualVisibleFromMonth:0}),
    payment('late',{dueYear:2033,recurrence:'negyedéves',predictiveWindowDays:8}));
  await sync();
  const byId=id=>service.scheduled.filter(n=>n.data.taskId===id);
  assert.equal(byId('child').length,0);
  assert.equal(byId('root').length,2);
  assert.match(byId('root')[0].body,/500/);
  assert.equal(byId('root')[0].trigger,budapestTime('2028-03-29','09:00'));
  assert.equal(byId('annual')[0].trigger,budapestTime('2029-01-01','09:00'));
  assert.equal(byId('late')[0].trigger,budapestTime('2033-02-20','09:00'));
  child.paidByMonth['2028-03']=true;
  await sync();
  assert.equal(byId('root').length,1);
});

test('Az állandó bevásárlólista csak tartalmi változáskor frissül, hiba és újraindítás után pótolható',async()=>{
  let visible=[{identifier:'legacy',kind:'shopping-list'}, {identifier:'fizrutin-payment-summary'}];
  let shows=0;
  const adapter={
    async presented(){ return visible; },
    async canShow(){return true;},
    async dismiss(id){visible=visible.filter(n=>n.identifier!==id);},
    async show(summary){shows++;await this.dismiss(shoppingId);visible.push({...summary,identifier:shoppingId});},
  };
  const items = ['A','B','C','D'].map(title=>({title,completed:false,quantity:'1 db'}));
  const refresh=()=>syncShoppingState(adapter,items,true);
  await refresh();
  await refresh();
  assert.equal(shows,1);
  assert.match(visible.at(-1).body,/és még 1/);
  items[1].completed=true;
  await refresh();
  assert.equal(shows,2);
  assert.equal(visible.length,2);
  await adapter.dismiss(shoppingId);
  await refresh();
  assert.equal(shows,3);
  await syncShoppingState(adapter,items,false);
  assert.deepEqual(visible,[{identifier:'fizrutin-payment-summary'}]);
  adapter.canShow=async()=>false;
  await refresh();
  assert.equal(shows,3);
});

function journalFixture(extra={}, vehicle={}) {
  const f=fixture();
  const car={id:'v',name:'Tesztjármű',kind:'vehicle',km:9000,asOf:'2027-12-01',archived:false,...vehicle};
  const plan={id:'p',vehicleId:'v',title:'Szerviz',firstDue:'2027-12-12',firstKm:10000,
    warnDays:7,warnKm:500,enabled:true,archived:false,...extra};
  const garage={plans:[plan],vehicles:[car],entries:[]};
  f.home.garage=garage;
  return {...f,garage,car,plan};
}

test('Napló: 09:01-kor még várakozó jelzés átnevezése és diszkrét cseréje pontosan egyszer',async()=>{
  for (const stage of ['due','soon']) for (const edit of [{title:'Új név'},{discreet:true}]) {
    const {service,sync,plan}=journalFixture({firstDue:stage==='due'?'2027-12-01':'2027-12-08'});
    const receipt=()=>service.journalReceipts.find(row=>row.key.endsWith(':'+stage));
    await sync();
    const id=service.scheduled[0].identifier;
    const writes=service.writes;
    assert.equal(receipt().state,'scheduled');
    service.now=budapestTime('2027-12-01','09:01');
    assert.match((await sync()).journalStatus.get('p').delivery,/Kézbesítésre vár/);
    assert.equal(receipt().state,'pending');
    assert.equal(service.writes,writes);
    Object.assign(plan,edit);
    await sync();
    assert.equal(receipt().state,'submitted');
    assert.ok(!service.scheduled.some(row=>row.identifier===id));
    assert.equal(service.presented.length,1);
    assert.equal(service.presented[0].identifier,id);
    if (edit.discreet) assert.doesNotMatch(JSON.stringify(service.presented),/Szerviz|Tesztjármű|km|2027/);
    else assert.match(service.presented[0].title,/Új név/);
    const after=service.writes;
    service.journalReceipts=JSON.parse(JSON.stringify(service.journalReceipts));
    assert.match((await sync()).journalStatus.get('p').delivery,/Megjelenítve/);
    assert.equal(receipt().state,'presented');
    assert.equal(service.presented.length,1);
    service.presented=[];
    await sync();
    assert.equal(service.writes,after);
  }
});

test('Napló: átfedő állapotnál a látható példány marad meg, a hiányzó régi nyugta nem igazol kézbesítést',async()=>{
  for (const shown of [false,true]) {
    const {sync,service}=journalFixture({firstDue:'2027-12-01'});
    await sync();
    service.journalReceipts=service.journalReceipts.map(({key,at})=>({key,at}));
    if (shown) service.presented=service.scheduled.slice();
    else service.scheduled=[];
    service.now+=120000;
    await sync();await sync();
    assert.equal(service.journalReceipts[0].state,shown?'presented':'unknown');
    assert.equal(service.scheduled.length,0);
    assert.equal(service.presented.length,Number(shown));
    assert.equal(service.writes,1);
  }
});

test('Napló: a 09:01-es jelzés biztonságosan újrapróbálható tár- és kézbesítési hiba után',async()=>{
  const {sync,service,plan}=journalFixture({firstDue:'2027-12-01'});
  await sync();
  service.now+=120000;
  plan.discreet=true;
  const persist=service.persistJournal;
  service.persistJournal=async()=>{throw Error('Nem írható');};
  assert.equal((await sync()).warning,true);
  assert.equal(service.scheduled.length,1);
  service.persistJournal=persist;
  service.fail=()=>true;
  assert.equal((await sync()).warning,true);
  assert.equal(service.scheduled.length,0);
  assert.equal(service.presented.length,0);
  assert.equal(service.journalReceipts[0].state,'replacing');
  service.fail=undefined;
  await sync();await sync();
  assert.equal(service.presented.length,1);
  assert.equal(service.writes,2);
  assert.equal(service.journalReceipts[0].state,'presented');
});

test('Napló: törlés közben ténylegesen kézbesített jelzés mellé nem küld másodikat',async()=>{
  const {sync,service,plan}=journalFixture({firstDue:'2027-12-01'});
  await sync();
  service.now+=120000;
  plan.title='Új név';
  service.cancel=async()=>{service.presented=service.scheduled;service.scheduled=[];};
  await sync();
  assert.equal(service.presented.length,1);
  assert.equal(service.journalReceipts[0].state,'presented');
  await sync();await sync();
  assert.equal(service.writes,1);
});

test('Napló: a megerősített 98 000 → 88 000 km javítás mindkét dátumot visszaépíti, ismétlés nélkül',async()=>{
  const {saveVehicle}=require('../src/garage/model');
  const {service,sync,home,car}=journalFixture({firstDue:'2027-01-30',firstKm:90000},{km:88000,asOf:'2027-01-01'});
  const day='2027-01-02';
  service.now=budapestTime(day,'12:00');
  const adjust=km=>{home.garage=saveVehicle(home.garage,{...car,km},day,true);};
  await sync();
  const initial=service.scheduled;
  assert.equal(initial.length,2);
  adjust(98000);
  await sync();
  assert.equal(service.scheduled.length,0);
  assert.equal(service.presented.length,1);
  adjust(88000);
  const report=await sync();
  assert.deepEqual(service.scheduled,initial);
  assert.equal(service.presented.length,0);
  assert.equal(report.journalStatus.get('p').next,'2027-01-23 09:00');
  const count=service.writes;
  service.journalReceipts=JSON.parse(JSON.stringify(service.journalReceipts));
  home.garage=JSON.parse(JSON.stringify(home.garage));
  await sync();await sync();
  assert.equal(service.writes,count);
  adjust(89500);await sync();
  assert.match(service.presented[0].body,/Hamarosan/);
  assert.equal(service.scheduled.length,1);
  adjust(90000);await sync();await sync();
  assert.equal(service.writes,count+2);
  assert.match(service.presented[0].body,/Esedékes/);
  assert.equal(service.scheduled.length,0);
  adjust(89800);await sync();
  assert.equal(service.scheduled.length,1,'Az érvényes előjelzést nem kell megismételni.');
  assert.equal(service.writes,count+3);
  adjust(88000);await sync();
  assert.equal(service.scheduled.length,2);
  adjust(89500);await sync();await sync();
  assert.equal(service.writes,count+5);
});

test('Napló: külön km-előjelzés és határ, érvényes dátumos nyugta és más terv érintetlen marad',async()=>{
  const {service,sync,garage,car,plan}=journalFixture({firstDue:undefined});
  garage.plans.push({...plan,id:'q',firstDue:'2027-11-30'});
  car.km=9600;
  await sync();
  const past=service.journalReceipts.find(r=>r.key.startsWith('q:'));
  assert.ok(past);
  plan.warnKm=100;
  await sync();
  plan.warnKm=500;
  await sync();
  assert.equal(service.writes,1,'Figyelmeztetési távolság módosítása ne ismételjen.');
  car.km=9000;
  await sync();
  assert.deepEqual(service.journalReceipts,[past]);
  car.km=9500;
  await sync();
  assert.equal(service.writes,2);
  car.km=10000;
  await sync();
  assert.equal(service.writes,3);
  car.km=9000;
  await sync();await sync();
  assert.deepEqual(service.journalReceipts,[past]);
  assert.equal(service.writes,3);
});

test('Napló: a már valóban lejárt dátumot nem éleszti újra az óraállás-javítás',async()=>{
  const {service,sync,car}=journalFixture();
  car.km=11000;
  await sync();
  service.presented=[];
  service.now=budapestTime('2027-12-13','10:00');
  car.km=9000;
  await sync();await sync();
  assert.equal(service.writes,1);
  assert.equal(service.journalReceipts.length,1);
  assert.equal(service.scheduled.length,0);
});

test('Napló: a régi formátumú téves km-határ nyugtája sem blokkolja az új ütemezést',async()=>{
  const {service,sync,car}=journalFixture();
  car.km=11000;
  await sync();
  service.journalReceipts=service.journalReceipts.map(({key,at})=>({key,at}));
  car.km=9000;
  await sync();
  assert.equal(service.scheduled.length,2);
  assert.equal(service.presented.length,0);
  const writes=service.writes;
  await sync();
  assert.equal(service.writes,writes);
});

test('Napló: a km előjelzés és a határ átlépése egyszer jelez, a dátumos példányok megszűnnek',async()=>{
  const {sync,service,car,plan,garage}=journalFixture();
  const report=await sync();
  assert.equal(report.journalStatus.get(plan.id).next,'2027-12-05 09:00');
  assert.deepEqual(service.scheduled.map(n=>n.channel),[journalChannel,journalChannel]);
  car.km=9500;
  await sync();
  assert.equal(service.scheduled.length,1);
  assert.equal(service.presented.length,1);
  assert.deepEqual(homeNotificationTarget(service.presented[0].data),{page:'journal',focusId:'p'});
  const resumed=fixture();
  resumed.home.garage=JSON.parse(JSON.stringify(garage));
  resumed.service.journalReceipts=JSON.parse(JSON.stringify(service.journalReceipts));
  resumed.service.scheduled=JSON.parse(JSON.stringify(service.scheduled));
  await resumed.sync();
  assert.equal(resumed.service.writes,0);
  car.km=9999;
  await sync();
  assert.equal(service.writes,3);
  car.km=10000;
  await sync();
  assert.equal(service.writes,4);
  assert.equal(service.scheduled.length,0);
  assert.match(service.presented[0].body,/Esedékes/);
  service.presented=[];
  car.km++;
  service.now=budapestTime('2027-12-13','10:00');
  await sync();
  assert.equal(service.writes,4);
  garage.entries.push({id:'job',planId:plan.id,vehicleId:car.id,title:'Kész',date:'2027-12-13',km:car.km});
  await sync();
  assert.equal(service.presented.length,0);
  assert.equal(service.scheduled.length,0);
});

test('Napló: általános terv, korábbi alkalom, halasztott kézbesítés és új ciklus',async()=>{
  const {sync,service,garage,plan}=journalFixture(
    {firstDue:undefined,firstKm:undefined,everyMonths:1},{kind:'general',km:undefined,asOf:undefined});
  await sync();
  assert.equal(service.writes,0);
  garage.entries.push({id:'a',planId:plan.id,title:'Próba',vehicleId:'v',date:'2027-11-30'});
  await sync();
  assert.match(service.scheduled[0].body,/Legutóbb: 2027-11-30/);
  service.now=budapestTime('2027-12-30','08:20');
  await sync();
  assert.equal(service.presented.length,0);
  assert.equal(service.scheduled.length,1);
  service.now=budapestTime('2027-12-30','09:01');
  await sync();
  assert.equal(service.scheduled.length,1);
  assert.equal(service.presented.length,0);
  service.scheduled=[];
  await sync();
  assert.equal(service.writes,2);
  garage.entries.push({id:'b',planId:plan.id,title:'Próba',vehicleId:'v',date:'2027-12-30'});
  await sync();
  assert.equal(service.scheduled.length,2);
  assert.equal(service.writes,4);
  assert.match(service.scheduled[0].body,/2028-01-30/);
  plan.archived=true;
  await sync();
  assert.equal(service.scheduled.length,0);
});

test('Napló: km dátum nélkül, előző bejegyzés és diszkrét figyelmeztetés',async()=>{
  const {sync,service,garage,plan,car}=journalFixture({firstDue:undefined,firstKm:undefined,everyKm:1000});
  garage.entries.push({id:'a',planId:plan.id,title:'Szerviz',vehicleId:'v',date:'',km:8100});
  await sync();
  assert.match(service.presented[0].body,/Legutóbb: 8 100 km/);
  plan.discreet=true;
  car.km=9100;
  await sync();
  assert.equal(service.presented.length,1);
  assert.doesNotMatch(JSON.stringify(service.presented),/Szerviz|Tesztjármű|km|100/);
  garage.entries.push({id:'b',planId:plan.id,title:'Szerviz',vehicleId:'v',date:'',km:9100});
  await sync();
  assert.equal(service.presented.length,0);
  car.km=10100;
  await sync();
  assert.equal(service.writes,3);
});

test('Napló: múltbeli tervek egyetlen diszkrét értesítésben, csatorna és hiba után ismételhető',async()=>{
  const {sync,service,garage,plan}=journalFixture({firstDue:'2027-11-30',discreet:true});
  garage.plans.push({...plan,id:'q',discreet:false});
  service.journalAccess='disabled';
  const denied=await sync();
  assert.equal(service.writes,0);
  assert.match(denied.journalStatus.get('p').error,/kapcsolva/);
  service.journalAccess='ready';
  service.fail=()=>true;
  const failed=await sync();
  assert.match(failed.journalStatus.get('q').error,/sikerült/);
  assert.equal(service.journalReceipts.length,0);
  service.fail=undefined;
  await sync();
  assert.equal(service.presented.length,1);
  assert.equal(service.writes,1);
  assert.deepEqual(homeNotificationTarget(service.presented[0].data),{page:'journal'});
  assert.doesNotMatch(JSON.stringify(service.presented),/Szerviz|Tesztjármű|km|2027/);
  await sync();
  assert.equal(service.writes,1);
  garage.vehicles[0].archived=true;
  await sync();
  assert.equal(service.presented.length,0);
});

test('Napló: 09:00 előtt esedékes dátum, a dátum és a km nem dupláz, közös keret és jóváhagyás',async()=>{
  const {sync,service,plan,car,tasks}=journalFixture({firstDue:'2027-12-01',warnDays:0});
  car.km=9500;
  service.limit=1;
  tasks.push(payment('x'));
  const result=await sync();
  assert.equal(service.presented.length,0);
  assert.equal(result.journalStatus.get(plan.id).next,'2027-12-01 09:00');
  assert.equal(service.scheduled.length,1);
  service.now+=120000;
  service.presented=service.scheduled;
  service.scheduled=[];
  car.km=10001;
  await sync();
  assert.equal(service.writes,2);
  assert.equal(service.scheduled[0].channel,taskChannel);
  service.presented=[];
  await sync();
  assert.equal(service.presented.length,0);
});

test('Napló: megszakadt nyugtamentésnél nem ismétli a már látható diszkrét jelzést',async()=>{
  const {sync,service,car}=journalFixture({firstDue:undefined,discreet:true});
  car.km=9800;
  const persist=service.persistJournal;
  service.persistJournal=async()=>{throw new Error('Íráshiba');};
  assert.equal((await sync()).warning,true);
  assert.equal(service.writes,1);
  assert.equal(service.journalReceipts.length,0);
  service.persistJournal=persist;
  await sync();
  assert.equal(service.writes,1);
  assert.equal(service.journalReceipts.length,1);
  car.km=10000;
  await sync();
  assert.equal(service.writes,2);
  assert.equal(service.presented.length,1);
});
