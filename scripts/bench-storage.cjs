// Node 22.13+; a régi megvalósítást az adott commitból olvassuk, checkout nélkül.
// A SQLite csak memóriában fut. Nem ér el sem valódi appadatot, sem fájlrendszeri adatbázist.
require('./register-ts.cjs');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {compileFunction} = require('node:vm');
const {DatabaseSync} = require('node:sqlite');
const ts = require('typescript');
const baseline = '6e7adac8e993772fef75de749ba3fd4faa97b307';
const modules = new Map();
function original(name) {
  if (modules.has(name)) return modules.get(name);
  if (!/^\.\/[a-zA-Z]+$/.test(name)) throw Error('Váratlan modul: '+name);
  const filename = baseline+':src/home/'+name.slice(2)+'.ts';
  const src = execFileSync('git',['--no-replace-objects','show',filename],{encoding:'utf8',cwd:__dirname});
  const js = ts.transpileModule(src, {compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,
  }}).outputText;
  const exports = {};
  modules.set(name,exports);
  compileFunction(js,['exports','require'],{filename})(exports,original);
  return exports;
}
const old = {...original('./stock'),...original('./ledger'),...original('./storage'),...original('./persistLedger')};
const app = {...require('../src/home/stock'),...require('../src/home/ledger'),
  ...require('../src/home/storage'),...require('../src/home/persistLedger')};

function sample() {
  const home = app.emptyHome();
  const {stock} = app.saveItem({stock:home.stock,shopping:[]},{title:'Minta',quantity:300},'sample');
  for (let i=0;i<2000;i++) {
    const itemId='sample-'+i;
    home.stock.items.push({...stock.items[0],id:itemId,title:'Termék '+i,quantity:286});
    for (let j=14;j>=0;j--) home.stock.movements.push({
      ...stock.movements[0],id:itemId+'-'+j,itemId,
      kind:j?'Felhasználás':'Nyitókészlet',previous:j?301-j:0,change:j?-1:300,quantity:300-j,
    });
  }
  return {home:app.validateHome(home,[],[]),shopping:[],expenses:[]};
}

function context(api) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE storage(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  const put = sql.prepare('INSERT OR REPLACE INTO storage VALUES(?,?)');
  const get = sql.prepare('SELECT v FROM storage WHERE k=?');
  const del = sql.prepare('DELETE FROM storage WHERE k=?');
  const times = {calc:0,json:0,sql:0,total:0,chars:0};
  function batch(run) {
    sql.exec('BEGIN');
    run();
    sql.exec('COMMIT');
  }
  function write(k,v) {
    times.chars+=v.length;
    put.run(k,v);
  }
  const store = {
    getItem:k=>get.get(k)?.v??null, setItem:write, removeItem:k=>del.run(k),
    multiGet:keys=>keys.map(k=>[k,get.get(k)?.v??null]),
    multiSet:entries=>batch(()=>entries.forEach(([k,v])=>write(k,v))),
    multiRemove:keys=>batch(()=>keys.forEach(k=>del.run(k))),
  };
  const db = api.createStorage(Object.fromEntries(Object.entries(store).map(([k,fn])=>[k,async (...args)=>{
    const start=performance.now();
    const result=fn(...args);
    times.sql+=performance.now()-start;
    return result;
  }])));
  const writer = api.createLedgerStorage(db.multiSet);
  return {
    api,times,
    async start(ledger) {
      await writer.write(ledger,true);
      times.sql=times.chars=0;
    },
    consume(input) {
      const start = performance.now();
      const next = api.changeStock(input,s=>api.moveStock(s,'sample-0','Felhasználás',1));
      times.calc+=performance.now()-start;
      return next;
    },
    async save(ledger) {
      const stringify = JSON.stringify;
      JSON.stringify = (...args)=>{
        const start = performance.now();
        const json = stringify(...args);
        times.json+=performance.now()-start;
        return json;
      };
      try {
        const start = performance.now();
        await writer.write(ledger,true);
        times.total+=performance.now()-start;
      } finally { JSON.stringify=stringify; }
    },
    async check(ledger) {
      const read=await app.readLedgerStorage(db);
      sql.close();
      const stored={home:read.home,shopping:JSON.parse(read.rawShopping),expenses:JSON.parse(read.rawExpenses)};
      app.validateHome(stored.home,stored.shopping,stored.expenses);
      assert.deepEqual(stored,JSON.parse(JSON.stringify(ledger)));
    },
  };
}

(async()=>{
  const before=context(old), after=context(app);
  let ledger=sample();
  const rows=[];
  await before.start(ledger);
  await after.start(ledger);
  for(let i=0;i<100;i++) {
    const legacy = before.consume(ledger);
    ledger = after.consume(ledger);
    assert.equal(legacy.home.stock.items[0].quantity,ledger.home.stock.items[0].quantity);
    // Minden lépésnél ugyanazt a példányt kapja mindkét író (azonos időbélyegek, ID-k).
    for (const ctx of i%2?[after,before]:[before,after]) {
      await ctx.save(ledger);
      if (i===0) ctx.times.first=ctx.times.chars;
    }
  }
  assert.equal(ledger.home.stock.items[0].quantity,186);
  assert.equal(ledger.home.stock.movements.length,30100);
  assert.ok(after.times.chars<before.times.chars*0.05);
  for(const ctx of [before,after]) {
    const {calc,json,sql,total,chars,first}=ctx.times;
    rows.push({version:ctx===before?'6e7adac':'current',calcMs:Math.round(calc),jsonMs:Math.round(json),
      prepMs:Math.round(total-json-sql),sqliteMs:Math.round(sql),saveTotalMs:Math.round(total),firstChars:first,chars});
    await ctx.check(ledger);
  }
  console.table(rows);
  console.log('OK: 2000 tétel, 30 000 mozgás + 100 fogyasztás, teljes visszaolvasás és egyezés.');
  console.log('Írt értékek karakterben, indexszel. saveTotalMs = jsonMs + prepMs + sqliteMs.');
  console.log('Node',process.version,'/ memóriabeli SQLite; nem Android- vagy képernyőmérés.');
})().catch(err=>{console.error(err);process.exitCode=1;});
