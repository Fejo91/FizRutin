// Node, memóriában futó modell és keresés. A 40a92bb forrását az adott Git
// objektumból olvassuk, a munkakönyvtár és a helyi adatok módosítása nélkül.
require('./register-ts.cjs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {compileFunction}=require('node:vm');
const ts=require('typescript');
const current={...require('../src/garage/model'),...require('../src/garage/accounting')};
const {journalIndex,rowId}=require('../src/garage/search');
const {dayKey}=require('../src/home/types');
const base='40a92bbd8cd454e5f4d02a88c2bb9050ded9e13b';
function source(name) {
  return execFileSync('git',['--no-replace-objects','show',base+':src/garage/'+name],{cwd:__dirname,encoding:'utf8'});
}
function legacy(code) {
  const js=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  compileFunction(js,['exports','require'])(exports,name=>{
    if (name==='./model') return model;
    if (name==='../home/types' || name==='../home/deadlines') return require('../src/garage/'+name);
    throw Error(name);
  });
  return exports;
}
const model=legacy(source('model.ts'));
const old={...model,...legacy(source('accounting.ts'))};
// Ugyanaz a szűrő, amit a képernyő useMemo-ja futtatott a 40a92bb-ben.
const screen=source('JournalScreen.tsx').replace(/\r/g,'');
const block=screen.split('const rows=useMemo(()=>{')[1].split('},[garage,index,query,topic,tab,filter,planId,pin]);')[0];
if (!block.includes('shown.sort') || block.includes('function show(')) throw Error('A minta eltér a vártól.');
const originalSearch=legacy([
  "const {plain}=require('../home/types');",
  ...screen.split('\n').filter(line=>/^const (has|rowId|fmtKm|priority)=/.test(line)),
  'export function search(garage,index,{tab,query,topic,planId,filter,pin}){',block,'}',
].join('\n')).search;

const now=dayKey();
const garage={vehicles:[],plans:[],entries:[]};
for (let i=0;i<100;i++) {
  const vehicleId='car-'+i;
  garage.vehicles.push({id:vehicleId,name:'Tesztjármű '+i,km:88000,asOf:'2025-01-01',archived:false});
  garage.plans.push({id:'plan-'+i,title:'Olajcsere',vehicleId,warnKm:500,warnDays:7,
    enabled:true,archived:false,everyKm:10000,everyMonths:12});
  for (let j=0;j<100;j++) {
    garage.entries.push({id:vehicleId+'-'+j,vehicleId,planId:'plan-'+i,
      title:j%3?'Szűrőcsere':'Olajcsere',cost:1200+j,booked:j%2===0,
      date:new Date(Date.UTC(2016,j,1)).toISOString().slice(0,10),km:30000+j*500});
  }
}
const initial=current.changeJournal({home:{},expenses:[]},()=>garage);
const count=100;
function bench(api) {
  api.validateGarage(initial.home.garage,now);
  let ledger=initial;
  let visits=0;
  // Instrumentálás külön futásban, az időmérésben nincsen Proxy.
  const entries=new Proxy(garage.entries,{get(t,k){if(k===Symbol.iterator) visits++;return t[k];}});
  const monitored=api.validateGarage({...garage,entries},now);
  visits=0;
  const move=(l,i)=>api.changeJournal(l,g=>api.saveVehicle(g,{...g.vehicles[0],km:88000+i},now));
  move({...initial,home:{garage:monitored}},1);
  const start=performance.now();
  for(let i=1;i<=count;i++) ledger=move(ledger,i);
  const elapsed=performance.now()-start;
  assert.equal(ledger.expenses,initial.expenses);
  assert.equal(ledger.home.garage.vehicles[0].km,88100);
  api.validateGarage(ledger.home.garage,now);
  return {elapsed,visits,ledger};
}
const before=bench(old),after=bench(current);
assert.deepEqual(before.ledger,after.ledger);
assert.equal(after.visits,0);
assert.deepEqual(old.serviceDues(before.ledger.home.garage,now),current.serviceDues(after.ledger.home.garage,now));

const filters=['','s','sz','szu','szur','szuro','olaj','terv','30 000','jarmu 4','csere'].flatMap(query=>
  [{tab:'entry',query,filter:'all'},{tab:'entry',query,filter:'booked'},{tab:'entry',query,topic:'car-4'},
   {tab:'entry',query,planId:'plan-8'},{tab:'topic',query},{tab:'plan',query}]);
function run(search) {
  const begin=performance.now();
  const ids=filters.map(filter=>search(filter).map(rowId));
  return {ms:performance.now()-begin,ids};
}
const oldIndex={plans:new Map(garage.plans.map(p=>[p.id,p])),vehicles:new Map(garage.vehicles.map(v=>[v.id,v])),
  dues:new Map(old.serviceDues(garage,now).map(d=>[d.plan.id,d]))};
const oldQueries=run(filter=>originalSearch(garage,oldIndex,filter));
const build=performance.now();
const index=journalIndex(garage,now);
const init=performance.now()-build;
const queries=run(index.search);
assert.deepEqual(queries.ids,oldQueries.ids);
const result=(version,saved,search)=>({version,passesPerReading:saved.visits,
  readingsMs:Math.round(saved.elapsed*100)/100,searchMs:Math.round(search*100)/100});
console.table([result('40a92bb',before,oldQueries.ms),result('current',after,init+queries.ms)]);
console.log('OK: 100 jármű, 100 terv, 10 000 bejegyzés (5000 könyvelt), 100 leolvasás és',
  filters.length,'keresés/szűrés. Az állapot, esedékesség és találati sorrend egyezik.');
console.log('Az új keresési idő az index felépítését is tartalmazza. Node',process.version,'– nem Android/UI mérés.');
