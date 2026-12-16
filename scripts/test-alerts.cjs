require('./register-ts.cjs');
const assert = require('node:assert/strict');
const test = require('node:test');
const {emptyDeadlines, newDeadline, saveRenewal} = require('../src/home/deadlines.ts');
const {emptyStock} = require('../src/home/stockModel.ts');
const {budapestTime, syncAlerts, channelId, homeNotificationTarget, homeLimit} = require('../src/home/alerts.ts');

function fixture() {
  const home = {stock:emptyStock(), documents:emptyDeadlines(), alerts:{mode:'immediate', time:'09:00'}};
  const service = {
    access:'ready', receipts:[], scheduled:[], presented:[], budapestDevice:true,
    writes:0, now: Date.parse('2027-12-01T07:59:00Z'),
    async snapshot() { return this; },
    async schedule(job) {
      if (this.fail?.(job)) throw new Error('Teszt: az ütemezés sikertelen');
      this.writes++;
      const notice = {...job, channel:channelId};
      const key = job.trigger === null ? 'presented' : 'scheduled';
      this[key] = [...this[key].filter(n => n.identifier !== job.identifier), notice];
    },
    async cancel(key) { this.scheduled = this.scheduled.filter(n => n.identifier !== key); },
    async dismiss(key) { this.presented = this.presented.filter(n => n.identifier !== key); },
    async persist(rows) { this.receipts = rows; },
  };
  const sync = (force = false) => syncAlerts(home,service,force,()=>service.now);
  return {home,service,sync};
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
  await sync(true);
  assert.equal(service.writes,11);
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
  await sync(true);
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
  for (let i=0; i<120; i++) home.documents.deadlines.push(newDeadline('Teszt '+i,'2028-02-29'));
  service.fail = job => job.title === 'Teszt 3';
  const first = await sync();
  assert.equal(first.warning,true);
  assert.ok(service.scheduled.length <= homeLimit);
  service.fail = undefined;
  const next = await sync();
  assert.equal(next.warning,true);
  assert.equal(service.writes,homeLimit);
  assert.equal(service.scheduled.length,homeLimit);
  assert.ok(service.scheduled.every(n => n.trigger === Date.parse('2027-12-01T08:00:00Z')));
});
