// Kizárólag memóriában futó szintetikus terheléspróba. A fájlrendszer,
// a React Native-híd és a Hermes költsége nincs benne a Node-időkben.
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {performance} = require('node:perf_hooks');

if (process.argv[2]!=='--run') {
  const result=spawnSync(process.execPath,['--expose-gc',__filename,'--run'],{stdio:'inherit'});
  if(result.error) throw result.error;
  process.exitCode=result.status??1;
} else {
  run().catch(error=>{console.error(error); process.exitCode=1;});
}

async function run(){
  require('./register-ts.cjs');
  const {streamBackup,readBackupJSON}=require('../src/home/backupStream');
  const {validateHome,emptyHome}=require('../src/home/ledger');
  const {createBackupPayload,parseBackup}=require('./load-app-logic.cjs')(['createBackupPayload','parseBackup'],{emptyHome,validateHome});
  const settings={visibilityModeAfterPaid:'hideUntilNext',statisticsBasis:'dueDate',showBackgroundSectionExpanded:false,
    shoppingActive:true,paymentSummaryEnabled:false};
  const empty={home:emptyHome(),shopping:[],expenses:[]};
  const heap=()=>process.memoryUsage().heapUsed;
  const round=n=>Number(n.toFixed(1));
  const note='ő'.repeat(600);
  const payload=count=>createBackupPayload([],[],[],settings,{...emptyHome(),garage:{
    vehicles:[{id:'v',name:'Minta',kind:'general',archived:false}],plans:[],
    entries:Array.from({length:count},(_,i)=>({id:'j'+i,vehicleId:'v',title:'Minta',date:'2026-01-03',note})),
  }});
  function old(data) {
    const start=performance.now();
    const text=JSON.stringify(data);
    const ms=performance.now()-start;
    return {ms,chars:text.length,bytes:Buffer.byteLength(text),hash:createHash('sha256').update(text).digest('hex')};
  }
  async function measure(count) {
    const data=payload(count);
    global.gc();
    const before=old(data);
    const buffer=Buffer.allocUnsafe(before.bytes);
    global.gc();
    const writeBase=heap();
    let writePeak=writeBase,offset=0,yields=0,maxMs=0,maxChunk=0;
    let start=performance.now(),resume=start;
    const tick=()=>{maxMs=Math.max(maxMs,performance.now()-resume);};
    const size=await streamBackup(data,{
      write(bytes){
        buffer.set(bytes,offset);
        offset+=bytes.length;
        writePeak=Math.max(writePeak,heap());
        maxChunk=Math.max(maxChunk,bytes.length);
      },
      async pause(){tick();yields++;await new Promise(resolve=>setTimeout(resolve,0));resume=performance.now();},
    });
    tick();
    const elapsed=performance.now()-start;
    assert.equal(offset,size);
    assert.equal(size,before.bytes);
    assert.equal(createHash('sha256').update(buffer).digest('hex'),before.hash);
    assert.ok(maxChunk<=98304);
    global.gc();
    const readBase=heap();
    let readPeak=readBase;
    start=performance.now();offset=0;
    const raw=await readBackupJSON(size,n=>{
      readPeak=Math.max(readPeak,heap());
      return buffer.subarray(offset,offset+=n);
    });
    const saved=parseBackup(raw,settings,empty);
    readPeak=Math.max(readPeak,heap());
    const readTime=performance.now()-start;
    assert.equal(saved.home.garage.entries.length,count);
    assert.equal(saved.home.garage.entries.at(-1).note,note);
    console.log(JSON.stringify({rows:count,chars:before.chars,bytes:size,oldRejected:before.chars>20_000_000,
      oldSyncStringifyMs:round(before.ms),streamMs:round(elapsed),streamMaxTurnMs:round(maxMs),yields,maxChunkBytes:maxChunk,
      writeSampledExtraHeapMiB:round((writePeak-writeBase)/1048576),
      readValidateMs:round(readTime),readSampledExtraHeapMiB:round((readPeak-readBase)/1048576)}));
  }
  console.log('Node '+process.version+' · memóriabeli célpuffer, lemez és natív híd nélkül · JS heap mintavétel (nem RSS)');
  for (const count of [1000,30000,40500,46900]) await measure(count);
}
