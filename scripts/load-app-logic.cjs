require('./register-ts.cjs');
const fs = require('node:fs');
const ts = require('typescript');
const occurrences = require('../src/finance/occurrences');
const statistics = require('../src/finance/statistics');

// Az App.tsx tényleges, UI-tól független függvényeit futtatjuk. A képernyőket,
// natív csomagokat és mellékhatásaikat nem kell Node alatt imitálni.
const file = fs.readFileSync(require.resolve('../App.tsx'),'utf8');
const source = ts.createSourceFile('App.tsx',file,ts.ScriptTarget.Latest,true);
const body = source.statements.filter(node =>
  (ts.isFunctionDeclaration(node) && !['App','RootApp'].includes(node.name?.text))
  || (ts.isVariableStatement(node) && /^(let cached|const (months|monthFromLabels) )/.test(node.getText()))
).map(n=>n.getText()).join('\n');

module.exports = function loadAppLogic(names, dependencies = {}) {
  const scope = {...occurrences, ...statistics, ...require('../src/finance/taskActivity'), ...require('../src/dates'), ...require('../src/finance/taskValidation'), ...dependencies};
  const code = ts.transpileModule(body+'\nreturn {'+names.join(',')+'};',
    {fileName:'App.tsx',compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  return new Function(...Object.keys(scope),code)(...Object.values(scope));
};
