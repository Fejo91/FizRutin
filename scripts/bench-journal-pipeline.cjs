// Csak szintetikus adat. A referencia a d48f223 Git-objektum, nem egy
// kézzel visszaírt korábbi algoritmus. A mérés a képernyők bemenetéig
// tart; nem része a React render, az Android híd vagy a fizikai lemez.
require('./register-ts.cjs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {compileFunction}=require('node:vm');
const ts=require('typescript');
const {dayKey}=require('../src/home/types');
const {emptyHome}=require('../src/home/ledger');
const {budapestTime}=require('../src/home/alerts');
const base='d48f22369de4a1a2c8a9966cbdc958463bc73af0';

function modules(load) {
  return Object.assign({},...['model','accounting','overview','search','notices'].map(name=>load('garage/'+name)),
    load('home/persistLedger'));
}
function baseline() {
  const sources=new Map();
  return modules(path=>{
    const code=execFileSync('git',['--no-replace-objects','show',base+':src/'+path+'.ts'],{cwd:__dirname,encoding:'utf8'});
    const js=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const exports={};
    compileFunction(js,['exports','require'])(exports,name=>{
      if (name==='./model') return sources.get('garage/model');
      if (name==='../home/types' || name==='../home/deadlines') return require('../src/garage/'+name);
      throw new Error('Ismeretlen modul: '+name);
    });
    sources.set(path,exports);
    return exports;
  });
}
const before=baseline(), after=modules(path=>require('../src/'+path));
const today=dayKey(), clock=budapestTime(today,'11:00');
const samples=11;

function sample(size) {
  const garage={vehicles:[],plans:[],entries:[]};
  const perCar=size/100;
  for (let i=0;i<100;i++) {
    const vehicleId='car'+i, planId='plan'+i;
    garage.vehicles.push({id:vehicleId,name:'Tesztjármű '+i,km:88000,asOf:today,archived:false});
    garage.plans.push({id:planId,title:'Olajcsere',vehicleId,warnKm:500,warnDays:7,
      enabled:true,archived:false,everyKm:10000,everyMonths:12});
    for (let j=0;j<perCar;j++) {
      const km=78006-(perCar-j-1)*100;
      garage.entries.push({id:vehicleId+'-'+j,vehicleId,planId,title:j%3?'Szűrőcsere':'Olajcsere',cost:1200+j,
        booked:j%2===0,date:new Date(Date.parse(today+'T00:00:00Z')-(perCar-j-1)*86400000).toISOString().slice(0,10),km});
    }
  }
  return after.changeJournal({home:emptyHome(),shopping:[],expenses:[]},()=>garage);
}
const selection={tab:'entry',topic:'',planId:'',filter:'all',query:'szuro'};
function driver(api,ledger) {
  api.validateGarage(ledger.home.garage,today);
  const history=api.historyIndex(ledger.home.garage.entries);
  let pageKeys;
  const store=api.createLedgerStorage(async changes=>{pageKeys=changes.map(([key])=>key);});
  store.hydrate(ledger,true);
  function frame() {
    const g=ledger.home.garage;
    const view=api.overview(g,today);
    const reminders=api.serviceDues(g,today).filter(d=>d.status==='due'||d.status==='soon');
    const index=api.journalIndex(g,today,history);
    const rows=index.search(selection);
    const notices=api.journalNotices(g,today,clock,budapestTime,[],[],[]);
    return {view,reminders,index,rows,notices};
  }
  frame(); // A km leolvasása előtt az előzmény már nyitva, a keresés aktív.
  return async delta=>{
    const start=performance.now();
    ledger=api.changeJournal(ledger,g=>api.saveVehicle(g,{...g.vehicles[0],km:88000+delta},today));
    await store.write(ledger,true);
    const result=frame();
    return {ms:performance.now()-start,ledger,pageKeys,...result};
  };
}

function check(a,b) {
  assert.deepEqual(b.pageKeys,[after.keys.topics]);
  assert.deepEqual(a.pageKeys,b.pageKeys);
  assert.deepEqual(a.ledger,b.ledger);
  assert.deepEqual(a.view.attention,b.view.attention);
  assert.deepEqual(a.reminders,b.reminders);
  assert.deepEqual(a.index.dues,b.index.dues);
  assert.deepEqual(a.notices.jobs,b.notices.jobs);
  assert.deepEqual(a.notices.instant,b.notices.instant);
  assert.deepEqual(a.rows.map(before.rowId),b.rows.map(after.rowId));
}

async function measure(size) {
  const ledger=sample(size);
  const a=driver(before,ledger), b=driver(after,ledger);
  const times=[[],[]];
  let prev,next;
  for (let i=1;i<=samples;i++) {
    if (i%2) { prev=await a(i); next=await b(i); }
    else { next=await b(i); prev=await a(i); }
    times[0].push(prev.ms);
    times[1].push(next.ms);
    check(prev,next);
  }
  // Csak a végén nyitjuk meg a naptárt.
  assert.deepEqual(prev.view.months,next.view.months);
  async function count(api) {
    let reads=0;
    const g=ledger.home.garage;
    const entries=new Proxy(g.entries,{get(t,k){
      if (typeof k==='string' && /^\d+$/.test(k)) reads++;
      return t[k];
    }});
    const step=driver(api,{...ledger,home:{...ledger.home,garage:{...g,entries}}});
    reads=0;
    await step(1);
    return reads;
  }
  const oldReads=await count(before), newReads=await count(after);
  assert.equal(newReads,0);
  const median=ms=>Number(ms.sort((a,b)=>a-b)[Math.floor(samples/2)].toFixed(2));
  return {size,oldReads,newReads,oldMedianMs:median(times[0]),newMedianMs:median(times[1])};
}

(async()=>{
  console.log('Node',process.version,'• d48f223 → jelenlegi •',samples,'váltott leolvasás mediánja');
  console.table([await measure(10000),await measure(50000)]);
  console.log('100 jármű + 100 terv: mentési lapok előkészítése, Teendők, Otthon, előzménykeresés, értesítési terv.');
  console.log('Azonos adatok, sorrend, jelzések és naptár. Olvasások: eredeti előzménytömb számozott elemei, külön futás.');
  console.log('Nem tartalmaz React-rajzolást, natív kézbesítést vagy lemezt.');
})().catch(err=>{console.error(err);process.exitCode=1;});
