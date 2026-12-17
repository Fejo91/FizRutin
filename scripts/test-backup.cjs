require('./register-ts.cjs');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {emptyHome,validateHome} = require('../src/home/ledger');
const {queueBackup,streamBackup,readBackupJSON,checkBackupSize,MAX_BACKUP_BYTES,formatBackupSize} = require('../src/home/backupStream');
const {writeBackupFile, readBackupFile, prepareRecovery, readRecovery} = require('../src/home/backupFiles');
const {createStorage} = require('../src/home/storage');
const {beforeRestoreKey,recoveryEntry} = require('../src/home/backupPolicy');
const {createBackupPayload,parseBackup} = require('./load-app-logic.cjs')(['createBackupPayload','parseBackup'],{emptyHome,validateHome});
const settings = {visibilityModeAfterPaid:'hideUntilNext',statisticsBasis:'dueDate',showBackgroundSectionExpanded:false,
  shoppingActive:true,paymentSummaryEnabled:false};
const task = {id:'t', title:'Havi díj', dueMonth:1,dueDay:15,dueYear:2026, recurrence:'havi', paid:false, notificationIds:['local-id']};
const empty = {home:emptyHome(),shopping:[],expenses:[]};
const validate = payload=>parseBackup(payload,settings,empty);
const make = home=>createBackupPayload([task],[],[],settings,home);
const free=200_000_000;

function fakeFile() {
  let chunks=[],length=0;
  return {
    exists:false,
    get size() {return length;},
    delete(){chunks=[]; length=0; this.exists=false;},
    create({overwrite}) {
      if (!overwrite && this.exists) throw Error('exists');
      this.delete(); this.exists=true;
    },
    bytes(){return Buffer.concat(chunks);},
    open(){
      const owner=this;
      let offset=0, input;
      return {
        writeBytes(bytes){
          const block=Buffer.from(owner.short?bytes.slice(0,-1):bytes);
          chunks.push(block); length+=block.length;
          owner.onWrite?.();
        },
        readBytes(count){
          input??=owner.bytes();
          const part=input.subarray(offset,offset+count);
          offset+=count;
          return part;
        },
        close(){owner.closed=true;},
      };
    },
  };
}
const parseBytes=bytes=>{
  let offset=0;
  return readBackupJSON(bytes.length,count=>bytes.subarray(offset,(offset+=count)));
};

test('A stream pontosan a régi formátumot írja, a többbájtos karaktereket és az escape-eket is megőrzi',async()=>{
  const prefix='{"s":"';
  const unusual={s:'a'.repeat(32767-prefix.length)+'💶\n"ő䌂',missing:undefined,
    values:[null,undefined,12.5,{quote:'\"} [',nested:[1,[],{}]}]};
  for (const payload of [unusual,make(emptyHome()),make({...emptyHome(),garage:{vehicles:[],plans:[],entries:[]}})]) {
    const expected=JSON.stringify(payload), parts=[];
    const size=await streamBackup(payload,{write:part=>parts.push(part)});
    assert.equal(Buffer.concat(parts).toString(),expected);
    assert.equal(size,Buffer.byteLength(expected));
    assert.deepEqual(await parseBytes(Buffer.from(expected)),JSON.parse(expected));
    assert.ok(parts.every(part=>part.length<=3*32768));
    if (payload.version) {
      const [,raw]=await prepareRecovery(payload,validate);
      assert.deepEqual(await readRecovery(raw,()=>assert.fail()),JSON.parse(expected));
      assert.ok(!raw.includes('local-id'));
    }
  }
});

test('Memóriakímélő nagy JSON: beágyazás, UTF-8 blokkhatár, zárójel, vessző, escape, üres tömb, hibás határ',async()=>{
  const rows=Array.from({length:3000},(_,i)=>({id:i,title:'[,{}]"\\,🙂'.repeat(60), nested:[i,{},[]]}));
  const payload={tasks:rows,a:{b:[]},y:[null,1,[3,4]],7:['sor'],other:'" [] ,{'};
  const bytes=Buffer.from(JSON.stringify(payload));
  assert.ok(bytes.length>=2_000_000);
  assert.deepEqual(await parseBytes(bytes),payload);
  const pad=' '.repeat(2_000_001);
  assert.deepEqual(await parseBytes(Buffer.from('["'+'x'.repeat(65533)+'💶"]'+pad)),['x'.repeat(65533)+'💶']);
  const row=JSON.stringify('a'.repeat(131072));
  for (const raw of ['['+row+',]','['+row+', ,2]','['+row+',{},missing]','['+row+' 3]', '[{]}','[1,2','{} {}','["\\', '[1] []','[1,[2}]','{"k":[1] "z":2}']) {
    await assert.rejects(parseBytes(Buffer.from(pad+raw)),SyntaxError);
  }
  await assert.rejects(parseBytes(Uint8Array.from([34,255,34])),/UTF-8/);
  await assert.rejects(readBackupJSON(3,()=>new Uint8Array([91,93])),/hiányos/);
});

test('A telepített Expo natív UTF-8 dekódolójával, TextEncoder nélküli futtatókörnyezetben is bájtpontos',async()=>{
  const {TextDecoder,TextEncoder}=globalThis;
  try {
    globalThis.TextDecoder=require('../node_modules/expo/src/winter/TextDecoder.ts').TextDecoder;
    globalThis.TextEncoder=undefined;
    const data={rows:Array(3000).fill({note:'űőú😄漢ó'.repeat(65)})},parts=[];
    await streamBackup(data,{write:b=>parts.push(b)});
    const bytes=Buffer.concat(parts);
    assert.equal(bytes.toString('utf8'),JSON.stringify(data));
    assert.deepEqual(await parseBytes(bytes),data);
  } finally { Object.assign(globalThis,{TextEncoder,TextDecoder}); }
});

test('A 20M karakternél nagyobb, érvényes v11 export, visszaolvasás és import előtti mentés együtt működik',async()=>{
  const note='ő'.repeat(600);
  const payload=make({...emptyHome(),garage:{
    vehicles:[{id:'v',name:'Minta',kind:'general',archived:false}],plans:[],
    entries:Array.from({length:30000},(_,i)=>({id:'j'+i,vehicleId:'v',title:'Minta',date:'2026-01-03',note})),
  }});
  assert.throws(()=>recoveryEntry(payload,validate,20_000_000),/túl nagy/);
  const file=fakeFile();
  const [,ref]=await prepareRecovery(payload,validate,{previous:null,free,files:()=>file});
  assert.ok(file.size>38_000_000 && file.size<39_000_000);
  assert.ok(ref.length<100);
  const saved=validate(await readRecovery(ref,()=>file));
  assert.equal(saved.home.garage.entries.length,30000);
  assert.equal(saved.home.garage.entries.at(-1).note,note);
  assert.equal(saved.home.garage.entries.at(-1).id,'j29999');
});

test('Korlátellenőrzés még olvasás előtt, megtelt tárhely, rövid írás és elavult automatikus mentés',async()=>{
  checkBackupSize(MAX_BACKUP_BYTES);
  assert.equal(formatBackupSize(MAX_BACKUP_BYTES),'60,00 MB');
  await assert.rejects(readBackupJSON(MAX_BACKUP_BYTES+1,()=>assert.fail()),/60 MB/);
  const file=fakeFile(), payload={items:Array(400).fill('ő'.repeat(1000))};
  await assert.rejects(writeBackupFile(file,payload,1),/Tárhelyhiány/);
  await assert.rejects(writeBackupFile(file,payload,2*1024*1024+100_000),/Tárhelyhiány/);
  assert.equal(file.exists,false);
  file.short=true;
  await assert.rejects(writeBackupFile(file,payload,free),/hiányos/);
  assert.equal(file.exists,false);
  file.short=false;
  let stale=false;
  file.onWrite=()=>{stale=true;};
  assert.equal(await writeBackupFile(file,payload,free,{stale:()=>stale}),null);
  assert.ok(file.closed && !file.exists);
  await assert.rejects(readBackupFile(file),/hiányzik/);
  const serial=[];
  await Promise.all([
    assert.rejects(queueBackup(async()=>{serial.push(1); await Promise.resolve(); serial.push(2); throw Error('tárhely');}),/tárhely/),
    queueBackup(async()=>serial.push(3)),
  ]);
  assert.deepEqual(serial,[1,2,3]);
});

test('Két rekesz: korábbi DB-s mentés, fájlhiba, sikertelen ellenőrzés és azonos méretű sérülés',async()=>{
  const slots=[fakeFile(),fakeFile()],files=i=>slots[i];
  const payload=make(emptyHome());
  const raw=JSON.stringify(payload);
  assert.deepEqual(await readRecovery(raw,files),JSON.parse(raw));
  const [,first]=await prepareRecovery(payload,validate,{previous:raw,free,files});
  slots[1].short=true;
  await assert.rejects(prepareRecovery(payload,validate,{previous:first,free,files}),/hiányos/);
  slots[1].short=false;
  await assert.rejects(prepareRecovery({...payload,home:null},validate,{previous:first,free,files}));
  assert.deepEqual(await readRecovery(first,files),JSON.parse(raw));
  const [,second]=await prepareRecovery(payload,validate,{previous:first,free,files});
  assert.notEqual(first,second);
  await writeBackupFile(slots[1],JSON.parse(raw.replace('Havi díj','Napi díj')),free,{overwrite:true});
  await assert.rejects(readRecovery(second,files),/sérült/);
  await assert.rejects(readRecovery('file-v1:../:1:0',()=>assert.fail()),/hivatkozás/);
});

test('Azonos lapok újrahasználata, kötegelt import megszakítása és sikertelen indexcsere nem törli a régi másolatot',async()=>{
  const data=new Map(),written=[];
  let fault;
  const store={
    async getItem(k){return data.get(k)??null;},
    async multiGet(keys){return keys.map(k=>[k,data.get(k)??null]);},
    async setItem(k,v){
      if (fault==='commit') throw Error('commit');
      data.set(k,v);
      if (fault==='after') throw Error('postcommit');
    },
    async multiSet(rows){
      for (const [k,v] of rows) {
        data.set(k,v); written.push(k);
        if (fault==='full' && written.length===18) throw Error('SQLITE_FULL');
      }
    },
    async multiRemove(keys){keys.forEach(k=>data.delete(k));},
  };
  const table='@fizrutin/journal-entries';
  const importRows=(tag,num)=>createStorage(store).multiSet([[beforeRestoreKey,tag],
    [table,{rows:40,width:1,changed:Array.from({length:40},(_,i)=>[i,JSON.stringify([i<num?tag:'old'])])}]]);
  await importRows('old',40);
  const original=new Map(data);
  for (fault of ['full','commit']) {
    written.length=0;
    await assert.rejects(importRows('new',32));
    assert.deepEqual(data,original);
    assert.equal(await createStorage(store).getItem(beforeRestoreKey),'old');
  }
  fault=undefined;
  written.length=0;
  await importRows('new',1);
  assert.equal(written.length,2,'csak az új mutató és egy megváltozott lap');
  const loaded=JSON.parse(await createStorage(store).getItem(table));
  assert.deepEqual(loaded,[...Array(39).fill('old'),'new']);
  fault='after';
  assert.equal(await importRows('next',33),'verified');
  assert.equal(await createStorage(store).getItem(beforeRestoreKey),'next');
  assert.equal(JSON.parse(await createStorage(store).getItem(table)).at(-1),'next');
});
