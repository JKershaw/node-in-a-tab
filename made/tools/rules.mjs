// The changes that are made to Node's library while building, because a line can't run in a browser.
// Each names the file and the reason. Read this list again before every new version of Node.
import * as acorn from 'acorn';
import { makeModules } from '../src/layer/esm.js';
const { rewrite } = makeModules({ acorn });

export const rules = [
  {
    file: /./, only: /\bawait\b/,
    why: 'A browser doesn\'t carry the context of AsyncLocalStorage over an `await`. So every `await` puts it back itself, in the library as in a program (src/layer/esm.js). No line moves.',
    change(s) { const r = rewrite(s, { module: false }); if (r.uid !== '$' || r.code.includes('$import(')) throw new Error('names are taken'); return r.code; },
  },
  {
    file: 'internal/per_context/primordials',
    why: 'Large arrays are pushed in pieces of 65536 arguments, and the stack of a worker in Chromium is too small for that. 16384 always fit.',
    change: (s) => s.replace('let end = 0x10000;', 'let end = 0x4000;').replace('end += 0x10000;', 'end += 0x4000;'),
  },
  {
    file: 'internal/timers',
    why: 'Between two immediates the layer leaves processImmediate by an exception, so that the browser runs the promises, and calls it again. If a promise has cleared the next immediate meanwhile, the function needs the one before it, which it only knew in a local variable. No line moves.',
    change: (s) => s
      .replace('  function processImmediate() {\n', '  let previousImmediate; function processImmediate() {\n')
      .replace('    let prevImmediate;\n', '    let prevImmediate = previousImmediate; previousImmediate = undefined;\n')
      .replace('      if (ranAtLeastOneImmediate)\n        runNextTicks();\n      else', '      if (ranAtLeastOneImmediate) {\n        previousImmediate = prevImmediate; runNextTicks(); previousImmediate = undefined; }\n      else'),
  },
  {
    file: 'internal/util/inspector',
    why: 'The repl asks the inspector for a preview of what is being typed, and for the names of `let` and `const`. There is no inspector in a browser. The library has a way for a Node that was built without one, and takes it with this. `require(\'inspector\')` itself still loads, and says its name when it is used.',
    change: (s) => s.replace("const { hasInspector } = internalBinding('config');", 'const hasInspector = false;'),
  },
];
