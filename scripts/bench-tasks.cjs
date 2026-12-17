// A kiinduló állapothoz a 40a92bb commit kell. Sem felhasználói adatot,
// sem natív modult nem olvasunk: az akkori tiszta TS kódot futtatjuk.
require('./register-ts.cjs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const ts = require('typescript');
const { buildTaskEntries } = require('../src/finance/taskActivity');
const { indexTaskChildren, toMonthKey } = require('../src/finance/occurrences');
const revision = '40a92bbd8cd454e5f4d02a88c2bb9050ded9e13b';
const read = file => execFileSync('git',['show',revision+':'+file],{encoding:'utf8'}).replace(/\r/g,'');
const compile = code => ts.transpileModule(code, {
  fileName:'data.tsx', compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS},
}).outputText;
function reference() {
  const occurrence = {};
  new Function('exports',compile(read('src/finance/occurrences.ts')))(occurrence);
  const input = read('App.tsx');
  const source = ts.createSourceFile('App.tsx',input,ts.ScriptTarget.Latest,true);
  const helpers = source.statements.filter(node =>
    ts.isFunctionDeclaration(node) && !['App', 'RootApp'].includes(node.name?.text)
  ).map(node=>node.getText()).join('\n');
  const group = input.split('const taskChildrenByParentId = useMemo(() => {')[1].split('}, [tasks]);')[0];
  const body = input.split('const teendokEntries = useMemo(() => {')[1].split('}, [taskChildrenByParentId, tasks, today]);')[0];
  const scope = {...occurrence};
  const sourceText = helpers + '\nlet taskStatusSnapshot = [];\nreturn (tasks, today) => {\n' +
    'const taskChildrenByParentId = (()=>{'+group+'})();\n'+body+'\n};';
  return new Function(...Object.keys(scope), compile(sourceText))(...Object.values(scope));
}
const original = reference();
const today = new Date(2026,0,15);
const history = Object.fromEntries(Array.from({length:24},(_,m)=>[toMonthKey(2024+Math.floor(m/12),m%12),true]));
const tasks = Array.from({length:1000},(_,i)=>({
  id:'p'+i, title:'Havi díj '+i, itemType:'payment', dueYear:2024, dueMonth:0, dueDay:i%28+1,
  paid:false, recurrence:'havi', paymentType:'rezsi', amount:9000, paidByMonth:{...history},
}));
for (let i=0; i<100; i++) tasks.push({
  ...tasks[i], id:'c'+i, parentTaskId:'p'+i, recurrence:undefined, monthlyAmount:9000,
  amount:216000, endDueYear:2025, endDueMonth:11, endDueDay:31,
});

const before = () => original(tasks,today);
const after = () => buildTaskEntries(tasks,today,indexTaskChildren(tasks));
const compared = after().map(({settlementAmount,...rest}) => rest);
assert.deepEqual(before(),compared);
function ms(fn) {
  const start = performance.now();
  fn();
  return performance.now() - start;
}
const oldTimes = [], newTimes = [];
for (let i=0; i<7; i++) {
  if (i%2) { newTimes.push(ms(after)); oldTimes.push(ms(before)); }
  else { oldTimes.push(ms(before)); newTimes.push(ms(after)); }
}
const median = values => Number(values.sort((a,b)=>a-b)[3].toFixed(2));
console.log({
  node:process.version, reference:revision.slice(0,7), parents:compared.length, children:100,
  months:24, samples:7, sameEntries:true, medianMs:{before:median(oldTimes),after:median(newTimes)},
});
