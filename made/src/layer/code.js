// builtins, contextify, module_wrap, modules, cjs_lexer, errors, types: how code is found, compiled and named
import { makeModules } from './esm.js';
import { init as initLexer, initSync as lexerSync, parse as lexerParse } from 'cjs-module-lexer';
import { toBytes, toText } from '../files.js';

export function codeBindings(L) {
  const { sys, bindings, data, host, symbols, privateSymbols, callbacks, Errno, AsyncWrap } = L, evalGlobal = L.browser.eval, RealProxy = globalThis.Proxy, RealError = Error;

  // ---- The library: text in shared memory, compiled file by file at the first need
  // Part 0 is there from the start. The kernel fetches another one into its place when a program needs something in it.
  const where = new Map(data.files.map(([id, start, length, wide, part]) => [id, [start, length, wide, part]])), parts = host.lib.map((b) => new Uint8Array(b, 4)), there = host.lib.map((b) => new Int32Array(b, 0, 1));
  const need = (part) => { if (Atomics.load(there[part], 0) === 1) return; const r = L.askNow({ q: 'library', part }); if (r.error) throw L.error(Error, r.error, `A part of Node's library could not be loaded: ${r.text}`); };
  L.binary = (name) => { const i = data.parts.findIndex((p) => p.name === name); need(i); return parts[i].slice(0, data.parts[i].size); };
  const PARAMS = (id) => id.startsWith('internal/per_context/') ? 'exports, primordials, privateSymbols, perIsolateSymbols' :      // src/node_builtins.cc, LookupAndCompile
    id === 'internal/bootstrap/realm' ? 'process, getLinkedBinding, getInternalBinding, primordials' :
      /^internal\/(main|bootstrap)\//.test(id) ? 'process, require, internalBinding, primordials' : 'exports, require, module, process, internalBinding, primordials';
  const utf8 = new L.browser.TextDecoder(), latin = new L.browser.TextDecoder('latin1');
  const source = L.source = (id) => { const w = where.get(id); if (!w) throw new Error('No such built-in module: ' + id); need(w[3]); return (w[2] ? utf8 : latin).decode(parts[w[3]].slice(w[0], w[0] + w[1])); };
  const compileLibrary = L.compileLibrary = (id) => evalGlobal(`(($frame) => (function (${PARAMS(id)}) {${source(id)}\n}))\n//# sourceURL=node:${id}`)(L.frames);
  const ids = [...where.keys()].filter((x) => !x.startsWith('internal/per_context/') || true);
  bindings.builtins = () => ({
    builtinIds: ids, builtinCategories: { canBeRequired: data.builtinCategories.canBeRequired ?? ids, cannotBeRequired: data.builtinCategories.cannotBeRequired ?? [] },
    get natives() { const o = {}; for (const id of ids) Object.defineProperty(o, id, { __proto__: null, enumerable: true, configurable: true, get: () => source(id) }); return o; },
    config: data.config, compileFunction: compileLibrary,
    setInternalLoaders(ib, req) { L.loaders.internalBinding = ib; L.loaders.require = req; }, hasCachedBuiltins: () => true, importBuiltinSourceTextModule: L.no('importBuiltinSourceTextModule'),
  });

  // ---- Stack traces. V8 calls Error.prepareStackTrace with its frames. The layer's own frames are taken out,
  // the names that come from compiling with `eval` are put right, and Node's own function writes the text.
  const ahead = new Map();                                   // how far our own beginning pushes the first line of a file to the right
  const own = host.scriptUrl; let prepare, user, inside = false;
  class CallSite {
    #c; #name; #col;
    constructor(c, name, col) { this.#c = c; this.#name = name; this.#col = col; }
    getFileName() { return this.#c.getScriptNameOrSourceURL(); } getScriptNameOrSourceURL() { return this.#c.getScriptNameOrSourceURL(); } getLineNumber() { return this.#c.getLineNumber(); } getColumnNumber() { return this.#col; }
    getFunctionName() { return this.#name; } getTypeName() { return this.#c.getTypeName(); } getMethodName() { return this.#name === null ? null : this.#c.getMethodName(); } getThis() { return undefined; } getFunction() { return undefined; }
    getEvalOrigin() { return undefined; } isNative() { return false; } isToplevel() { return this.#c.isToplevel(); } isEval() { return false; } isConstructor() { return this.#c.isConstructor(); } isAsync() { return this.#c.isAsync(); } isPromiseAll() { return this.#c.isPromiseAll(); } getPromiseIndex() { return this.#c.getPromiseIndex(); }
    getScriptHash() { return this.#c.getScriptHash?.() ?? ''; } getEnclosingLineNumber() { return this.#c.getEnclosingLineNumber?.(); } getEnclosingColumnNumber() { return this.#c.getEnclosingColumnNumber?.(); } getPosition() { return this.#c.getPosition(); }
    toString() {
      const at = `${this.getFileName()}:${this.getLineNumber()}:${this.getColumnNumber()}`, c = this.#c, n = this.#name;
      if (n === 'Object.<anonymous>') return `${n} (${at})`;
      if (n === null && (c.isToplevel() || esm.has(this.getFileName())) && !c.isConstructor()) return c.isAsync() ? `async ${at}` : at;
      const s = c.toString().replace(/ ?\(?[^( ]*:\d+:\d+\)?$/, '');
      return s ? `${s.replace(/\beval \[as ([^\]]+)\]/, '$1').replace(/^(\w+\.)?eval$/, (m, o) => (o ?? '') + '<anonymous>')} (${at})` : at;
    }
  }
  function mend(c) {
    const file = c.getScriptNameOrSourceURL() || '', line = c.getLineNumber(), col = c.getColumnNumber(), said = c.getFunctionName(), name = said && /\$frame\.(back|wait)\b/.test(said) ? null : said, eval_ = c.isEval() || name === 'eval';
    if (!file || line === null) return c;
    const shifts = (line === 1 && ahead.has(file)) || moved.get(file)?.has(line);
    if (!shifts && !eval_ && name === said) return c;
    const top = ahead.has(file) && (name === 'eval' || name === null) && c.getEnclosingLineNumber?.() === 1 && tops.has(file) ? (esm.has(file) || c.isToplevel() ? null : 'Object.<anonymous>') : name === 'eval' ? null : name;
    return new CallSite(c, top, shifts ? ownColumn(file, line, col) : col);
  }
  // From a column in what we compiled to the column in the program's own text
  const moved = new Map(), ownColumn = (file, line, col) => {
    if (line === 1) col -= ahead.get(file) ?? 0; let c = col - 1, back = 0;
    for (const [at, out, put, shown] of moved.get(file)?.get(line) ?? []) { if (at + back > c || (at + back === c && !put)) break; if (c < at + back + put) return shown + 1; back += put - out; }
    return Math.max(1, c - back + 1);
  };
  const tops = L.tops = new Set(), esm = new Set();          // files whose top is a function that we made, and which of them are modules
  const trim = (trace) => { const r = []; for (let i = 0; i < trace.length; i++) { const c = trace[i], f = c.getScriptNameOrSourceURL(); if (f === own || (!f && c.getFunctionName() === 'eval')) continue; if (!f && c.getFunctionName() === 'next' && r.length && r[r.length - 1].getFunctionName() === null && esm.has(r[r.length - 1].getFileName())) continue; r[r.length] = mend(c); } return r; };
  const limit = () => RealError.stackTraceLimit;
  const wrapped = new WeakMap(), unwrap = new WeakMap();
  const hook = (error, trace) => { trace = trim(trace); if (inside || !prepare) return prepare ? String(error) + trace.map((c) => `\n    at ${c}`).join('') : `${error}${trace.map((c) => `\n    at ${c}`).join('')}`; const u = user; inside = true; try { return prepare(globalThis, error, trace); } finally { inside = false; } };
  const forUser = (f) => { let w = wrapped.get(f); if (!w) { w = (error, trace) => hook(error, trace); wrapped.set(f, w); unwrap.set(w, f); } return w; };
  L.nameFrames = () => {                                       // after the library has put its own there
    const first = Object.getOwnPropertyDescriptor(RealError, 'prepareStackTrace')?.value; user = first; unwrap.set(hook, first);
    // Whoever reads it gets a function that also works on V8's own frames. Inside Node's function it is the program's.
    Object.defineProperty(RealError, 'prepareStackTrace', { __proto__: null, enumerable: false, configurable: true, get: () => inside ? user : user === first ? hook : typeof user === 'function' ? forUser(user) : user === undefined ? hook : user, set(v) { user = unwrap.get(v) ?? v; } });
  };
  RealError.prepareStackTrace = hook;
  const frames = L.callSites = (n, skip) => { const old = user, was = inside, lim = limit(); let r = []; user = (e, t) => t; inside = false; const p = prepare; prepare = (g, e, t) => { r = t; return ''; }; try { RealError.stackTraceLimit = n + 20; const o = {}; RealError.captureStackTrace(o); void o.stack; } finally { user = old; inside = was; prepare = p; RealError.stackTraceLimit = lim; } return r.slice(0, n); };

  // The line of the program with ^ below it, as V8 gives it with an error that nobody catches
  const sourceLine = (file, n) => { try { return (file.startsWith('node:') ? source(file.slice(5)) : L.decodeUtf8(sys.readFile(file.startsWith('file://') ? L.loaders.require('url').fileURLToPath(file) : file))).split('\n')[n - 1]; } catch { return undefined; } };
  // Chromium's V8 says where an error was made, and Node's where it was thrown. For `const err = new Error()` the `throw err` below it is meant.
  // The same for `throw new Error()`, unless it is one of Node's own, whose place both take from the stack.
  function thrown(file, n, col) {
    const line = sourceLine(file, n) ?? '', t = /\bthrow\s+$/.exec(line.slice(0, col - 1)); if (t && !/^new (ERR_|codes\.)/.test(line.slice(col - 1))) return [n, t.index + 1];
    const name = /(?:^|\s)(?:const|let|var)\s+([\w$]+)\s*=\s*$/.exec((sourceLine(file, n) ?? '').slice(0, col - 1))?.[1]; if (!name) return [n, col];
    for (let i = n; i < n + 30; i++) { const s = sourceLine(file, i); if (s === undefined) break; const at = s.indexOf(`throw ${name}`); if (at >= 0) return [i, at + 1]; } return [n, col];
  }
  let settled = false;                                       // an error from a promise is shown where it was made, by both
  function arrow(file, n, col, len = 1) { if (!settled) [n, col] = thrown(file, n, col); const s = sourceLine(file, n); if (s === undefined) return ''; return `${file}:${n}\n${s}\n${s.slice(0, col - 1).replace(/[^\t]/g, ' ')}${'^'.repeat(Math.max(1, len))}\n`; }
  // DecorateErrorStack: the place comes in front of the stack, and isn't printed a second time
  const DECORATED = privateSymbols.decorated_private_symbol, ARROW = privateSymbols.arrow_message_private_symbol;
  L.decorateStack = (err, text) => { try { if (!L.types.isNativeError(err) || err[DECORATED]) return; const { stack } = err; text ??= err[ARROW]; if (typeof stack !== 'string' || !text) return; L.hide(err, ARROW, text); L.hide(err, 'stack', `${text}\n${stack}`); L.hide(err, DECORATED, true); } catch { /* frozen */ } };
  function decorate(err, text) { try { L.hide(err, ARROW, text); L.hide(err, DECORATED, false); } catch { /* frozen */ } }
  // Compiles, and tells where in the file a syntax error is, which a browser keeps to itself
  L.syntax = (fn, code, file, module) => {
    try { return fn(); } catch (e) {
      if (!(e instanceof SyntaxError)) throw e; let err = e;
      if (e.pos !== undefined || e.loc) { const said = inWords(e, code); if (said) err = new SyntaxError(said); else try { evalGlobal(`(async function*(){"use strict";${code.replace(/^#!/, '//').replace(/\bimport\.meta\b/g, 'import_meta')}\n})`); err = new SyntaxError(e.message.replace(/ \(\d+:\d+\)$/, '')); } catch (x) { err = /import|export/.test(x.message) ? new SyntaxError(e.message.replace(/ \(\d+:\d+\)$/, '').replace(/^Unexpected token$/, `Unexpected token '${code[e.pos] ?? ''}'`)) : x; } }
      const at = position(code, module, /^Illegal return/.test(err.message)); if (at) { const s = code.split('\n')[at.line - 1] ?? ''; const word = at.end ? 0 : /^[\w$]+|^./.exec(s.slice(at.column))?.[0].length ?? 1;
        if (at.end && /^Unexpected token '[)}]'/.test(err.message)) err = new SyntaxError('Unexpected end of input');      // the bracket is the one that closes our function around the code
        decorate(err, `${file}:${at.line}\n${s}\n${s.slice(0, at.column).replace(/[^\t]/g, ' ')}${'^'.repeat(word)}\n`); }
      try { const [head] = String(err.stack).split('\n    at '); const rest = String(new Error('x').stack).split('\n    at ').slice(1); L.hide(err, 'stack', head + rest.map((l) => '\n    at ' + l).join('')); } catch { /* as it was */ }
      L.decorateStack(err); throw err;
    }
  };
  const inWords = (e, code) => {
    const rest = code.slice(e.pos), m = /^Unexpected token \(/.test(e.message) && (/^[\p{ID_Start}$_][\p{ID_Continue}$]*/u.exec(rest) ?? /^\d/.exec(rest) ?? /^['"`]/.exec(rest) ?? /^(=>|\.\.\.|[=!]==?|&&|\|\||\?\?|\?\.|[-+*/%&|^<>]=|\+\+|--|.)/s.exec(rest)); if (!m) return undefined;
    if (!rest) return 'Unexpected end of input'; const w = m[0]; if (/^\d/.test(w)) return 'Unexpected number'; if (/^['"]/.test(w)) return 'Unexpected string'; if (w === '`') return 'Unexpected template string';
    return /^[\p{ID_Start}$_]/u.test(w) && !/^(break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|function|if|import|in|instanceof|new|null|return|super|switch|this|throw|true|try|typeof|var|void|while|with)$/.test(w) ? `Unexpected identifier '${w}'` : `Unexpected token '${w}'`;
  };
  function position(code, module, noReturn) { try { modules().acorn.parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowReturnOutsideFunction: !module && !noReturn, allowHashBang: true, locations: true }); } catch (x) { return x.loc && { line: x.loc.line, column: x.loc.column, end: x.pos === code.length }; } return undefined; }
  let before, after;
  L.describe = (err, fromPromise) => { settled = !!fromPromise; try { return describe(err); } finally { settled = false; } };
  const describe = (err) => {
    const isError = err !== null && (typeof err === 'object' || typeof err === 'function');
    let where_ = '';
    if (isError) {
      where_ = err[DECORATED] ? '' : err[ARROW] ?? '';
      const done = err[DECORATED], at = L.thrownAt, m = typeof err.stack === 'string' && /\n    at (?:.*\()?((?:node:|file:\/\/|\/)[^\n]*?):(\d+):(\d+)\)?/.exec(err.stack);
      if (done) { /* it stands in the stack */ } else if (!where_ && at?.file && at.file !== own) where_ = arrow(at.file, at.line, ownColumn(at.file, at.line, at.column)); else if (!where_ && m) where_ = arrow(m[1], +m[2], +m[3]);
      if (where_) where_ += '\n';
    } else if (L.thrownAt?.file && L.thrownAt.file !== own) { const at = L.thrownAt; where_ = arrow(at.file, at.line, ownColumn(at.file, at.line, at.column));
    }
    if (before) try { before(err); } catch { /* as in C++ */ }
    let stack = isError ? err.stack : undefined;
    if (after && isError) try { stack = after(err) || stack; } catch { /* as in C++ */ }
    // Whatever isn't an error of V8 is printed as it is, with a hint if it is not even an object (node_errors.cc)
    const real = isError && L.types.isNativeError(err); if (!real) where_ = where_ && '\n' + where_.replace(/\n\n$/, '\n');
    if (typeof stack !== 'string') { let s; if (isError) { try { s = L.loaders.require('internal/util/inspect').inspect(err); } catch { s = String(err); } } else s = `${String(err)}\n(Use \`node --trace-uncaught ...\` to show where the exception was thrown)`; return `${where_ || 'Uncaught:\n'}${s}\n\nNode.js ${data.version}\n`; }
    return `${where_}${stack}\n\nNode.js ${data.version}\n`;
  };
  // Object::NoSideEffectsToString of V8: what a value is called without running anything of its own
  function plainly(v) {
    if (v === null || typeof v !== 'object') return typeof v === 'function' ? Function.prototype.toString.call(v) : String(v);
    const look = (k) => { for (let o = v; o; o = Object.getPrototypeOf(o)) { const d = Object.getOwnPropertyDescriptor(o, k); if (d) return d.value; } return undefined; }, own = look('toString');
    if (L.types.isNativeError(v) || own === RealError.prototype.toString) { const name = look('name'), message = look('message'), n = name === undefined ? 'Error' : plainly(name), m = message === undefined ? '' : plainly(message); return n && m ? `${n}: ${m}` : n || m; }
    const made = look('constructor'), name = typeof made === 'function' && Object.getOwnPropertyDescriptor(made, 'name')?.value;
    if (own === Object.prototype.toString && typeof name === 'string' && name) return `#<${name}>`;
    const tagged = look(Symbol.toStringTag); return `[object ${typeof tagged === 'string' ? tagged : Array.isArray(v) ? 'Array' : /^\[object (.*)\]$/.exec(Object.prototype.toString.call(v))?.[1] ?? 'Object'}]`;
  }
  bindings.errors = () => ({
    ...data.values.errors, setPrepareStackTraceCallback(cb) { prepare = cb; }, setGetSourceMapErrorSource: L.nop, setSourceMapsEnabled: L.nop, setMaybeCacheGeneratedSourceMap: L.nop,
    setEnhanceStackForFatalException(a, b) { before = a; after = b; }, noSideEffectsToString: plainly,
    triggerUncaughtException: (e, p) => { L.fatal(e, p); },
    getErrorSourcePositions(e) { const m = /\n    at (?:.*\()?([^\n]*?):(\d+):(\d+)\)?/.exec(e.stack) ?? []; const s = m[1] && sourceLine(m[1], +m[2]); return { sourceLine: s, scriptResourceName: m[1], lineNumber: +m[2], startColumn: m[3] - 1 }; },
  });

  // ---- AsyncLocalStorage across `await`, which a browser doesn't carry
  const carry = L.frames = { now: () => L.frame, set: (f) => { L.frame = f; }, back: (f, v) => { L.frame = f; return v; },
    wait: (x) => { held = x; return L.frame; }, it: () => { const x = held; held = undefined; return x; } };       // the operand comes first, and then the context of this very moment
  let held;
  L.carryFrames = () => {                                      // the same for then(), of the program and of the library
    const then = L.browser.then, bind = (f, at) => typeof f !== 'function' ? f : function(v) { const old = L.frame; L.frame = at; try { return f(v); } finally { L.frame = old; } };
    Object.defineProperty(Promise.prototype, 'then', { __proto__: null, writable: true, configurable: true, enumerable: false, value: { then(a, b) { return L.frame === undefined ? then.call(this, a, b) : then.call(this, bind(a, L.frame), bind(b, L.frame)); } }.then });
    const qm = globalThis.queueMicrotask; void qm;
  };

  // ---- Modules
  let made, acorn;
  const modules = () => made ??= Object.defineProperty(makeModules({ get acorn() { return modules().acorn; }, evalGlobal, privateSymbols, callbacks, RealProxy, contextEval: (c, code) => contextOf(c).eval(code), frames: carry,
    recall(key) { const b = sys.recall(key); if (!b) return undefined; const n = new DataView(b.buffer), h = n.getUint32(0), m = n.getUint32(4); return [utf8.decode(b.subarray(8, 8 + h)), utf8.decode(b.subarray(8 + h, 8 + h + m)), utf8.decode(b.subarray(8 + h + m))]; },
    keep(key, parts) { if (!parts[2].isWellFormed()) return; const [h, m, c] = parts.map((s) => L.encode(s, 'utf8')), b = new Uint8Array(8 + h.length + m.length + c.length), n = new DataView(b.buffer); n.setUint32(0, h.length); n.setUint32(4, m.length); b.set(h, 8); b.set(m, 8 + h.length); b.set(c, 8 + h.length + m.length); sys.keep(key, b); }, place: (e, url, code, a, b) => { const before = code.slice(0, a), n = before.split('\n').length, col = a - before.lastIndexOf('\n') - 1; decorate(e, `${url}:${n}\n${code.split('\n')[n - 1]}\n${' '.repeat(col)}${'^'.repeat(Math.max(1, b - a))}\n`); }, ahead: { set(f, n, moves) { ahead.set(f, n); moved.set(f, moves); tops.add(f); esm.add(f); } }, syntax: L.syntax }), 'acorn', { get() { if (!acorn) { const m = { exports: {} }; compileLibrary('internal/deps/acorn/acorn/dist/acorn').call(m.exports, m.exports, undefined, m); acorn = m.exports; } return acorn; } });
  L.pendingModules = () => made?.pending ?? 0; L.isNamespace = (v) => made?.namespaces.has(v) ?? false;
  L.rewrite = (code, o) => modules().rewrite(code, o);
  bindings.module_wrap = () => ({ ...data.values.module_wrap, ModuleWrap: modules().ModuleWrap,
    setImportModuleDynamicallyCallback(f) { callbacks.dynamic = f; }, setInitializeImportMetaObjectCallback(f) { callbacks.meta = f; },
    createRequiredModuleFacade: (w) => modules().facade(w), throwIfPromiseRejected: L.nop });
  let lexer = false;
  bindings.cjs_lexer = () => ({ parse(code) { if (!lexer) { lexerSync(); lexer = true; } try { const r = lexerParse(code); return [new Set(r.exports), r.reexports]; } catch { return [new Set(), []]; } } });
  void initLexer;

  const ESM_WORDS = /Cannot use import statement outside a module|Unexpected token 'export'|Cannot use 'import\.meta' outside a module/, ONLY_CJS = /Identifier '(module|exports|require|__filename|__dirname)' has already been declared|await is only valid in async functions|await isn't|missing \) after argument list|Unexpected (identifier|token|reserved word|strict mode)/;
  const asModule = (code) => { try { const r = modules().rewrite(code, { module: true }); return { ok: true, sure: r.requests.length > 0 || r.local.length > 0 || r.tla || r.indirect.length > 0 || r.stars.length > 0 || /\bimport\.meta\b|\bexport\b/.test(code) }; } catch { return { ok: false }; } };
  const tryAsModule = (code, message) => { if (ESM_WORDS.test(message)) return true; if (!ONLY_CJS.test(message)) return false; const r = asModule(code); return r.ok && (r.sure || /already been declared/.test(message)); };
  const mapUrl = (code) => { const m = [...code.matchAll(/^[ \t]*\/\/[#@] sourceMappingURL=(\S+)\s*$/gm)].pop(); return m?.[1]; };
  // `import()` in code made by eval would go to the browser's loader, and `await` would lose the context
  function prepareCode(code, id, name) {
    let text = code.charCodeAt(0) === 35 && code[1] === '!' ? '//' + code : code, u = '$';
    if (text !== code) text = '//' + code.slice(2);
    if (/\bimport\s*(\(|\/\*|\/\/|\.)|\bawait\b/.test(code)) try { const r = modules().rewrite(code, { module: false }); text = r.code; u = r.uid; if (name) moved.set(name, r.moves); } catch { /* the compiler below says it better */ }
    return { text, u, args: [modules_(id, name), carry] };
  }
  const modules_ = (id, name) => (...a) => modules().dyn(id, name)(...a);
  // On the first line, so that line numbers are the program's own
  function compile(code, filename, params, id, context, line = 0, column = 0) {
    const { text, u, args } = prepareCode(code, id, filename);
    const head = `(${u}import, ${u}frame) => (function (${params.join(', ')}) {`;
    if (filename) { ahead.set(filename, head.length); tops.add(filename); }
    const all = `${'\n'.repeat(Math.max(0, line))}${head}${' '.repeat(Math.max(0, column))}${text}\n})${filename ? `\n//# sourceURL=${filename}` : ''}`;
    return L.syntax(() => (context ? context.eval(all) : evalGlobal(all))(...args), code, filename || 'evalmachine.<anonymous>', false);
  }
  const contexts = new WeakMap();
  // `let`, `const` and `class` at the top of a script stay for the next one. In an eval they don't, so there they become
  // assignments to names that are made before. Gives the code and those names, each with whether it is a constant
  function lasting(code) {
    if (!/\b(let|const|class)\b/.test(code) || /^\s*\((async\s+)?function/.test(code)) return undefined;
    let ast; try { ast = modules().acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' }); } catch { return undefined; }
    const words = new Map(), edits = [], pattern = (p, k) => { if (!p) return; if (p.type === 'Identifier') words.set(p.name, k); else if (p.type === 'ObjectPattern') p.properties.forEach((q) => pattern(q.value ?? q.argument, k)); else if (p.type === 'ArrayPattern') p.elements.forEach((q) => pattern(q, k)); else pattern(p.left ?? p.argument, k); };
    for (const n of ast.body) {
      if (n.type === 'ClassDeclaration') { words.set(n.id.name, false); edits.push([n.start, n.start, `void (${n.id.name} = `], [n.end, n.end, ');']); }
      if (n.type !== 'VariableDeclaration' || (n.kind !== 'let' && n.kind !== 'const')) continue;
      const end = code[n.end - 1] === ';' ? n.end - 1 : n.end; for (const d of n.declarations) { pattern(d.id, n.kind === 'const'); if (!d.init) edits.push([d.end, d.end, ' = undefined']); }
      edits.push([n.start, n.start + n.kind.length, 'void ('], [end, end, code[n.end - 1] === ';' ? ')' : ');']);
    }
    if (!words.size) return undefined; edits.sort((a, b) => a[0] - b[0]);
    let out = '', at = 0; for (const [a, b, s] of edits) { out += code.slice(at, a) + s; at = b; } return { code: out + code.slice(at), words };
  }
  const again = (k) => { throw new SyntaxError(`Identifier '${k}' has already been declared`); }, declared = new Set(), importScripts = globalThis.importScripts?.bind(globalThis);
  function globalScript(code) {
    const l = lasting(code); if (!l) return evalGlobal(code); for (const k of l.words.keys()) if (declared.has(k)) again(k);
    const { URL: U } = L.browser, u = U.createObjectURL(new RealBlob([`let ${[...l.words.keys()].join(', ')};`], { type: 'text/javascript' })); try { importScripts(u); } catch (e) { throw e instanceof RealSyntaxError ? new SyntaxError(e.message) : e; } finally { U.revokeObjectURL(u); }
    for (const k of l.words.keys()) declared.add(k); return evalGlobal(l.code);
  }
  const RealBlob = globalThis.Blob, RealSyntaxError = SyntaxError;
  class Context {                                              // The same world, but its code sees the variables that it was given
    constructor(object) {
      this.object = object; const words = this.words = new Map(), assigned = this.assigned = new Set();      // name: { value, fixed }, and names that are only assigned to
      const scope = new RealProxy(object, {
        has: (t, k) => words.has(k) || assigned.has(k) || typeof k === 'string' && k !== '$run' && k !== 'eval' && k !== 'arguments' && (k in t || k === 'globalThis' || NODE_ONLY.has(k)),
        get: (t, k) => k === Symbol.unscopables ? undefined : words.has(k) ? words.get(k).value : k === 'globalThis' ? t : t[k], set: (t, k, v) => { const w = words.get(k); if (w) { if (w.fixed) throw new TypeError('Assignment to constant variable.'); w.value = v; w.fixed = w.constant; return true; } t[k] = v; return true; },
      });
      this.eval = evalGlobal('(function ($scope) { with ($scope) { return function ($run) { return eval($run); }; } })')(scope).bind(new RealProxy(object, { get: (t, k) => k in t || typeof k !== 'string' || NODE_ONLY.has(k) || k === 'global' ? t[k] : globalThis[k], has: (t, k) => k in t || (typeof k === 'string' && !NODE_ONLY.has(k) && k in globalThis) }));
    }
    // The eval runs in a function, whose own variables would hide those of the context. So `var x = 1` at the top becomes `x = 1`,
    // functions are given to the context first, and so is every name that is only assigned to.
    run(code, file) {
      const { object, words, assigned } = this; let ast, hoist = ''; const l = lasting(code); if (l) { for (const k of l.words.keys()) if (words.has(k)) again(k); for (const [k, constant] of l.words) words.set(k, { value: undefined, constant, fixed: false }); code = l.code; }
      try { ast = modules().acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' }); } catch { return this.eval(code); }
      const names = new Set(), edits = [];
      const pattern = (p) => { if (!p) return; if (p.type === 'Identifier') names.add(p.name); else if (p.type === 'ObjectPattern') p.properties.forEach((q) => pattern(q.value ?? q.argument)); else if (p.type === 'ArrayPattern') p.elements.forEach(pattern); else pattern(p.left ?? p.argument); };
      // What a function declares itself is no name of the context, also if it is assigned to there
      const mine = (n, out = new Set(), top = true) => { if (!n || typeof n !== 'object') return out; if (Array.isArray(n)) { for (const x of n) mine(x, out, false); return out; } const add = (p) => { if (!p) return; if (p.type === 'Identifier') out.add(p.name); else if (p.type === 'ObjectPattern') p.properties.forEach((q) => add(q.value ?? q.argument)); else if (p.type === 'ArrayPattern') p.elements.forEach(add); else add(p.left ?? p.argument); }; if (/Function/.test(n.type ?? '')) { if (n.id && n.type !== 'FunctionDeclaration') out.add(n.id.name); if (top) n.params.forEach(add); else { if (n.id) out.add(n.id.name); return out; } } if (n.type === 'VariableDeclarator') add(n.id); if (n.type === 'ClassDeclaration') add(n.id); if (n.type === 'CatchClause') add(n.param); for (const k in n) if (k !== 'type') mine(n[k], out, false); return out; };
      const scopes = [mine({ type: 'Program', body: ast.body.filter((n) => n.type === 'BlockStatement') })];
      const walk = (n, inside, head) => {
        if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { for (const x of n) walk(x, inside); return; }
        if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier' && !(n.left.name in globalThis) && !scopes.some((s) => s.has(n.left.name)) && ast.body[0]?.directive !== 'use strict') assigned.add(n.left.name);
        const isFunction = /Function/.test(n.type ?? ''); if (isFunction) { inside = true; scopes.push(mine(n)); }
        if (n.type === 'VariableDeclaration' && n.kind === 'var' && !inside) {
          n.declarations.forEach((d) => pattern(d.id)); const o = !head && n.declarations.some((d) => d.id.type === 'ObjectPattern'), bare = n.declarations.every((d) => !d.init) && !head;
          edits.push([n.start, n.start + 3, bare ? 'void' : o ? ' (' : '   ']); if (!head) { const end = code[n.end - 1] === ';' ? n.end - 1 : n.end; edits.push([end, end, o ? '), void 0' : ', void 0']); }      // a `var` has no value of its own
        }
        for (const k in n) if (k !== 'type') walk(n[k], inside, /^For/.test(n.type) && (k === 'init' || k === 'left'));
        if (isFunction) scopes.pop();
      };
      walk(ast.body, false); edits.sort((a, b) => a[0] - b[0]);
      for (const s of ast.body) if (s.type === 'FunctionDeclaration') hoist += `var $0 = (globalThis.${s.id.name} = ${s.id.name});`;
      const strict = ast.body[0]?.directive === 'use strict'; if (!strict) for (const n of names) if (!(n in object) && !words.has(n)) object[n] = undefined;
      let out = '', at = 0; for (const [a, b, s] of edits) { out += code.slice(at, a) + s; at = b; }
      const ours = (strict ? '"use strict";' : '') + hoist; if (ours && code[0] !== '\n') ahead.set(file, ours.length); else ahead.delete(file);
      return this.eval(ours + out + code.slice(at));
    }
  }
  const NODE_ONLY = new Set(['process', 'require', 'module', 'exports', 'global', 'Buffer', 'console', 'setTimeout', 'setInterval', 'setImmediate', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'URL', 'URLSearchParams', 'fetch', 'performance', 'TextEncoder', 'TextDecoder', 'structuredClone', 'atob', 'btoa', 'crypto', 'navigator', 'Event', 'EventTarget', 'AbortController', 'AbortSignal', 'Blob', '__filename', '__dirname']);
  const CONTEXT = privateSymbols.contextify_context_private_symbol;
  const contextOf = (o) => { const c = contexts.get(o); if (!c) throw new TypeError('The object is not a context'); return c; };
  class ContextifyScript {
    #code; #file; #id; #line; #column;
    constructor(code, filename = 'evalmachine.<anonymous>', line = 0, column = 0, cached, produce, context, id) {
      this.#file = filename; this.#line = line; this.#column = column;
      const { text, u, args } = prepareCode(code, id, filename); this.#id = args; this.#code = text; this.u = undefined; delete this.u;
      this.#prefix = u; L.hide(this, privateSymbols.host_defined_option_symbol, id); this.sourceMapURL = mapUrl(code); if (cached) this.cachedDataRejected = false;
      // Looks for syntax errors now, as V8 does, and runs it later
      L.syntax(() => { try { new Function(text); } catch (e) { if (/Illegal return/.test(e.message)) throw e; throw e; } if (/\breturn\b/.test(text)) { try { modules().acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script' }); } catch (e) { if (/'return' outside/.test(e.message)) throw new SyntaxError('Illegal return statement'); } } }, code, filename, false);
    }
    #prefix;
    createCachedData() { return L.toBuffer(new Uint8Array(0)); }
    runInContext(object, timeout, displayErrors, breakOnSigint, breakOnFirstLine) {
      const u = this.#prefix, uses = this.#code.includes(`${u}import`) || this.#code.includes(`${u}frame`);
      const text = `${'\n'.repeat(Math.max(0, this.#line))}${' '.repeat(Math.max(0, this.#column))}${this.#code}\n//# sourceURL=${this.#file}`;
      if (uses) { L.hide(globalThis, `${u}import`, this.#id[0]); L.hide(globalThis, `${u}frame`, this.#id[1]); }
            if (displayErrors === false) return object === null || object === undefined ? globalScript(text) : contextOf(object).run(text, this.#file);
      try { return object === null || object === undefined ? globalScript(text) : contextOf(object).run(text, this.#file); } catch (e) {
        if (L.types.isNativeError(e) && typeof e.stack === 'string') { const m = /\n    at (?:.*\()?([^\n(]*?):(\d+):(\d+)\)?/.exec(e.stack); if (m && m[1] === this.#file) { const [n, c] = thrown(m[1], +m[2], +m[3]), s = this.#code.split('\n')[n - 1 - this.#line]; if (s !== undefined) L.decorateStack(e, `${m[1]}:${n}\n${s}\n${' '.repeat(Math.max(0, c - 1 - (n - 1 === this.#line ? this.#column : 0)))}^\n`); } }
        throw e;
      }
    }
  }
  bindings.contextify = () => ({ ...data.values.contextify, ContextifyScript,
    makeContext(object, name, origin, strings, wasm, queue, id) { if (typeof object === 'symbol') object = {}; if (!contexts.has(object)) { contexts.set(object, new Context(object)); L.hide(object, CONTEXT, object); L.hide(object, privateSymbols.host_defined_option_symbol, id); } return object; },
    compileFunction(code, filename, line, column, cached, produce, context, extensions, params = [], id) { const fn = compile(code, filename, params, id, context && contextOf(context), line, column); L.hide(fn, privateSymbols.host_defined_option_symbol, id); return { __proto__: null, function: fn, sourceMapURL: mapUrl(code), sourceURL: filename, ...(cached ? { cachedDataRejected: false } : {}) }; },
    startSigintWatchdog: () => true, stopSigintWatchdog: () => false, watchdogHasPendingSigint: () => false, measureMemory: L.no('vm.measureMemory'),
    constants: { measureMemory: { mode: { SUMMARY: 0, DETAILED: 1 }, execution: { DEFAULT: 0, EAGER: 1 } } },
    containsModuleSyntax(code, filename, url, vars) { try { new Function('exports', 'require', 'module', '__filename', '__dirname', code.replace(/^#!/, '//').replace(/\bimport\s*\(/g, 'import_(')); return false; } catch (e) { return tryAsModule(code, e.message) || asModule(code).sure === true; } },
    compileFunctionForCJSLoader(code, filename, isSea, detect) {
      let fn, canParseAsESM = false;
      try { fn = compile(code, filename, ['exports', 'require', 'module', '__filename', '__dirname'], symbols.vm_dynamic_import_default_internal); } catch (e) {
        if (!(e instanceof SyntaxError) || !tryAsModule(code, e.message)) throw e; canParseAsESM = true; if (!detect) throw e;
      }
      return { __proto__: null, cachedDataRejected: false, sourceMapURL: mapUrl(code), sourceURL: filename, function: fn, canParseAsESM };
    } });

  // ---- package.json (node_modules.cc)
  const seen = new Map();
  const bad = (p, base, message) => { const e = L.error(Error, 'ERR_INVALID_PACKAGE_CONFIG', `Invalid package config ${p}.${base ? ` while importing ${base}.` : ''}${message ? ` ${message}` : ''}`); return e; };
  function pkg(p, base) {
    let s; try { s = sys.stat(p); } catch { return undefined; }
    const key = `${s.ino} ${s.mtime} ${s.size}`, old = seen.get(p); if (old?.key === key) return old.value;
    let j; try { j = JSON.parse(L.decodeUtf8(sys.readFile(p)).replace(/^\ufeff/, '')); } catch (e) { if (!(e instanceof Errno)) throw bad(p, base); if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code)) return undefined; throw L.error(Error, 'ERR_INVALID_PACKAGE_CONFIG', `Cannot read package config ${p}: ${data.uvErrors[e.code]?.[1]}.`); }
    if (j === null || typeof j !== 'object') throw bad(p, base);
    const str = (v) => typeof v === 'string' ? v : undefined, field = (v) => typeof v === 'string' ? v : v !== null && typeof v === 'object' ? JSON.stringify(v) : undefined;
    const value = [str(j.name), str(j.main), j.type === 'module' || j.type === 'commonjs' ? j.type : 'none', field(j.imports), field(j.exports), p]; seen.set(p, { key, value }); return value;
  }
  const up = (p) => { for (let d = p; ;) { const i = d.lastIndexOf('/'); if (i < 0) return undefined; d = d.slice(0, i); if (!d.endsWith('/node_modules')) { const r = pkg(d + '/package.json'); if (r) return r; } } };
  const fromUrl = (u) => u.startsWith('file:') ? decodeURIComponent(new L.browser.URL(u).pathname) : u;
  bindings.modules = () => ({ ...data.values.modules,
    readPackageJSON: (p, isESM, base, specifier) => pkg(p, base && specifier ? `"${specifier}" from ${base}` : undefined), getNearestParentPackageJSON: (p) => up(p), getNearestParentPackageJSONType: (p) => up(p)?.[2] ?? 'none',
    getPackageScopeConfig: (u) => { const p = fromUrl(u); return up(p) ?? '/package.json'; }, getPackageType: (u) => { const t = up(fromUrl(u))?.[2]; return t === 'none' ? undefined : t; },
    setLazyPathHelpers(meta, url) { const f = fromUrl(url); meta.dirname = f.slice(0, f.lastIndexOf('/')) || '/'; meta.filename = f; },
    enableCompileCache: () => [3], getCompileCacheDir: L.nop, flushCompileCache: L.nop, getCompileCacheEntry: L.nop, saveCompileCacheEntry: L.nop, compileCacheStatus: ['FAILED', 'ENABLED', 'ALREADY_ENABLED', 'DISABLED'] });

  // ---- What kind of thing a value is. Nothing here is fooled by Symbol.toStringTag, except where NOTES.md says so.
  const get = (P, k) => Object.getOwnPropertyDescriptor(P, k).get, TA = Object.getPrototypeOf(Uint8Array.prototype), tag = Object.prototype.toString, call = Function.prototype.call;
  const taTag = call.bind(get(TA, Symbol.toStringTag)), is = (f, ...a) => (v) => { if (v === null || typeof v !== 'object') return false; try { f.call(v, ...a); return true; } catch { return false; } };
  const kind = (re) => (f) => typeof f === 'function' && re.test(Function.prototype.toString.call(f)) && fnTag(f);
  const protos = { async: Object.getPrototypeOf(async () => {}), gen: Object.getPrototypeOf(function* () {}), agen: Object.getPrototypeOf(async function* () {}) };
  const chain = (f, ...ps) => { for (let p = f; p; p = Object.getPrototypeOf(p)) if (ps.includes(p)) return true; return false; }, fnTag = () => true;
  const mapNext = Object.getPrototypeOf(new Map().entries()), setNext = Object.getPrototypeOf(new Set().values()), genProto = [protos.gen.prototype, protos.agen.prototype];
  const nativeTag = (v, P, name) => { if (v === null || typeof v !== 'object') return false; for (let p = Object.getPrototypeOf(v); p; p = Object.getPrototypeOf(p)) if (p === P) return !Object.hasOwn(v, 'next') && tag.call(v) === `[object ${name}]`; return false; };
  const T = {
    isExternal: () => false, isDate: is(Date.prototype.getTime), isBigIntObject: is(BigInt.prototype.valueOf), isBooleanObject: is(Boolean.prototype.valueOf), isNumberObject: is(Number.prototype.valueOf), isStringObject: is(String.prototype.valueOf), isSymbolObject: is(Symbol.prototype.valueOf),
    isArgumentsObject: (v) => v !== null && typeof v === 'object' && !(Symbol.toStringTag in v) && tag.call(v) === '[object Arguments]',
    isNativeError: (v) => RealError.isError ? RealError.isError(v) && !(typeof DOMException !== 'undefined' && v instanceof L.browser.DOMException) : v instanceof RealError,
    isRegExp: (v) => v !== RegExp.prototype && is(get(RegExp.prototype, 'global'))(v), isAsyncFunction: (f) => typeof f === 'function' && chain(f, protos.async, protos.agen), isGeneratorFunction: (f) => typeof f === 'function' && chain(f, protos.gen, protos.agen),
    isGeneratorObject: (v) => v !== null && typeof v === 'object' && genProto.some((p) => p.isPrototypeOf(v)) && /Generator\]$/.test(tag.call(v)), isPromise: (v) => v !== null && typeof v === 'object' && v instanceof L.browser.Promise && v !== Promise.prototype && isRealPromise(v),
    isMap: is(get(Map.prototype, 'size')), isSet: is(get(Set.prototype, 'size')), isMapIterator: (v) => nativeTag(v, mapNext, 'Map Iterator'), isSetIterator: (v) => nativeTag(v, setNext, 'Set Iterator'), isWeakMap: is(WeakMap.prototype.has, {}), isWeakSet: is(WeakSet.prototype.has, {}),
    isArrayBuffer: is(get(ArrayBuffer.prototype, 'byteLength')), isDataView: is(get(DataView.prototype, 'buffer')), isSharedArrayBuffer: is(get(SharedArrayBuffer.prototype, 'byteLength')), isProxy: (v) => proxies.has(v), isModuleNamespaceObject: (v) => L.isNamespace(v), isEventTarget: () => false,
    isArrayBufferView: ArrayBuffer.isView, isTypedArray: (v) => taTag(v) !== undefined, isUint8Array: (v) => taTag(v) === 'Uint8Array',
  };
  L.browser.DOMException = globalThis.DOMException;
  const isRealPromise = (v) => { let c; try { c = Object.getOwnPropertyDescriptor(v, 'constructor'); if (!Object.isExtensible(v) || c) return tag.call(v) === '[object Promise]' || c !== undefined; L.browser.then.call(new RealProxy({}, {}), L.nop); } catch { /* expected */ } try { return !!L.browser.Promise.prototype && tag.call(v) !== '[object Object]'; } catch { return true; } };
  T.isAnyArrayBuffer = (v) => T.isArrayBuffer(v) || T.isSharedArrayBuffer(v); T.isBoxedPrimitive = (v) => T.isNumberObject(v) || T.isStringObject(v) || T.isBooleanObject(v) || T.isBigIntObject(v) || T.isSymbolObject(v);
  void kind; L.types = T; bindings.types = () => ({ ...T });

  // `new Function('x', 'return import(x)')`: Node's loader has to get it, seen from the file that made the function
  L.watchFunction = () => {
    const Real = globalThis.Function, make = (C, args, target) => {
      const body = args.length ? args[args.length - 1] : ''; if (typeof body !== 'string' || !/\bimport\s*\(/.test(body)) return Reflect.construct(C, args, target);
      Reflect.construct(C, args, target); const file = L.callSites(12).map((c) => c.getFileName()).find((f) => f && !f.startsWith('node:')), kept = moved.get(file), { text, u, args: given } = prepareCode(`(function anonymous(${args.slice(0, -1).join(',')}\n) {\n${body}\n})`, symbols.vm_dynamic_import_default_internal, file && file.startsWith('file:') ? L.loaders.require('url').fileURLToPath(file) : file);
      if (kept) moved.set(file, kept); else moved.delete(file); return evalGlobal(`(${u}import, ${u}frame) => ${text}`)(...given);
    };
    const F = new RealProxy(Real, { construct: (C, args, target) => make(C, args, target === F ? C : target), apply: (C, _, args) => make(C, args, C) });
    globalThis.Function = F; L.hide(Real.prototype, 'constructor', F);
  };

  // util.inspect must recognise a Proxy, and JavaScript can't. So we remember those that are made.
  const proxies = L.proxies = new WeakMap();
  L.rememberProxies = () => {
    globalThis.Proxy = new RealProxy(RealProxy, { construct(C, [t, h]) { const p = new C(t, h); proxies.set(p, [t, h]); return p; }, get(C, k) { return k === 'revocable' ? revocable : Reflect.get(C, k); } });
    const revocable = function revocable(t, h) { const x = RealProxy.revocable(t, h), pair = [t, h]; proxies.set(x.proxy, pair); const { revoke } = x; return { proxy: x.proxy, revoke: (0, () => { pair[0] = pair[1] = null; revoke(); }) }; };
  };
  void toBytes; void toText; void AsyncWrap;
}
