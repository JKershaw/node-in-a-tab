// Modules with `import`, compiled to functions, because the browser's own modules can't be run synchronously,
// and can't come from a file system. makeModules({ acorn, evalGlobal, privateSymbols, callbacks, RealProxy }) gives what module_wrap needs.
self.makeModules = function makeModules(given) {
  'use strict';
  const { evalGlobal, privateSymbols, callbacks, RealProxy, frames, ahead } = given;
  const OPT = { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true };
  const isFn = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';
  function patternNames(p, out) {
    if (!p) return out;
    switch (p.type) {
      case 'Identifier': out.add(p.name); break;
      case 'ObjectPattern': for (const q of p.properties) patternNames(q.value || q.argument, out); break;
      case 'ArrayPattern': for (const q of p.elements) patternNames(q, out); break;
      case 'AssignmentPattern': patternNames(p.left, out); break;
      case 'RestElement': patternNames(p.argument, out); break;
    }
    return out;
  }
  const kids = (n, f) => { for (const k in n) { const v = n[k]; if (v && typeof v === 'object') { if (Array.isArray(v)) { for (const x of v) if (x && x.type) f(x, k); } else if (v.type) f(v, k); } } };
  function vars(n, out) { if (n.type === 'VariableDeclaration' && n.kind === 'var') for (const d of n.declarations) patternNames(d.id, out); if (!isFn(n)) kids(n, (c) => vars(c, out)); }
  function lexical(list, out) { for (const s of list) { const d = s.declaration || s; if (d.type === 'VariableDeclaration' && d.kind !== 'var') for (const x of d.declarations) patternNames(x.id, out); else if ((d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') && d.id) out.add(d.id.name); } return out; }

  function rewrite(code, { module }) {       // Every change stays on its line, so that line numbers remain the program's
    const ast = given.acorn.parse(code, module ? OPT : { ...OPT, sourceType: 'script', allowReturnOutsideFunction: true });
    // A browser does not carry AsyncLocalStorage's context across `await`, so `await x` becomes $frame.back($frame.now(), await x).
    const edits = [], imports = new Map(), requests = [], local = [], indirect = [], stars = [];
    let tla = false, uid = '$'; while (code.includes(uid + 'im')) uid += '$';
    const edit = (a, b, s) => edits.push([a, b, s]);
    const blank = (a, b) => edit(a, b, code.slice(a, b).replace(/[^\n]/g, ''));
    const request = (n) => { const attributes = { __proto__: null }; for (const a of n.attributes || []) attributes[a.key.name ?? a.key.value] = a.value.value;
      const key = JSON.stringify([n.source.value, attributes]); let i = requests.findIndex((r) => r.key === key); if (i < 0) i = requests.push({ key, specifier: n.source.value, attributes }) - 1; return i; };
    const nameOf = (x) => x.name ?? x.value;
    if (module) for (const n of ast.body) {
      if (n.type === 'ImportDeclaration') { const r = request(n); for (const s of n.specifiers) imports.set(s.local.name, [r, s.type === 'ImportNamespaceSpecifier' ? '*' : s.type === 'ImportDefaultSpecifier' ? 'default' : nameOf(s.imported)]); }
      else if (n.source) request(n);
    }
    function walk(n, scopes, parent, key) {
      switch (n.type) {
        case 'Identifier': {
          if (!imports.has(n.name) || scopes.some((s) => s.has(n.name))) return;
          if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
          if ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && key === 'key' && !parent.computed) return;
          if (/^(Labeled|Break|Continue)Statement$/.test(parent.type) || parent.type === 'MetaProperty') return;
          const to = `${uid}im.${n.name}`;
          edit(n.start, n.end, parent.type === 'Property' && parent.shorthand ? `${n.name}: ${to}` : parent.type === 'CallExpression' && key === 'callee' || parent.type === 'TaggedTemplateExpression' ? `(0, ${to})` : to);
          return;
        }
        case 'Property': if (n.shorthand) { walk(n.value, scopes, n, 'value'); return; } break;
        case 'ImportExpression': edit(n.start, n.start + 6, `${uid}import`); break;
        case 'MetaProperty': if (n.meta.name === 'import') edit(n.start, n.end, `${uid}meta()`); return;
        case 'AwaitExpression': if (!scopes.fn) tla = true; edit(n.start, n.start, `${uid}frame.back(${uid}frame.now(), `); edit(n.end, n.end, ')'); break;
        case 'TryStatement': if (/\bawait\b/.test(code.slice(n.start, n.end))) {
          const v = `${uid}t${n.start}`, s = `${uid}frame.set(${v});`; edit(n.start, n.start, `{const ${v} = ${uid}frame.now(); `);
          for (const b of [n.handler?.body, n.finalizer]) if (b) edit(b.start + 1, b.start + 1, s); edit(n.end, n.end, '}'); } break;
        case 'ForOfStatement': if (n.await && !scopes.fn) tla = true; break;
        case 'VariableDeclaration': if (n.kind === 'await using' && !scopes.fn) tla = true; break;
        case 'ImportDeclaration': blank(n.start, n.end); return;
        case 'ExportAllDeclaration': { const r = request(n); if (n.exported) indirect.push([nameOf(n.exported), r, '*']); else stars.push(r); blank(n.start, n.end); return; }
        case 'ExportNamedDeclaration':
          if (n.declaration) { const names = new Set(); if (n.declaration.id) names.add(n.declaration.id.name); else for (const d of n.declaration.declarations) patternNames(d.id, names); for (const x of names) local.push([x, x]); blank(n.start, n.declaration.start); walk(n.declaration, scopes, n, 'declaration'); return; }
          for (const s of n.specifiers) { const from = nameOf(s.local), as = nameOf(s.exported);
            if (n.source) indirect.push([as, request(n), from]); else if (imports.has(from)) { const [r, x] = imports.get(from); indirect.push([as, r, x]); } else local.push([as, from]); }
          blank(n.start, n.end); return;
        case 'ExportDefaultDeclaration': {
          const d = n.declaration;
          if (/^(Function|Class)Declaration$/.test(d.type)) {
            if (d.id) { local.push(['default', d.id.name]); blank(n.start, d.start); }
            else if (d.type === 'FunctionDeclaration') { local.push(['default', `${uid}default`]); blank(n.start, d.start); const m = /^(async\s+)?function\s*\*?/.exec(code.slice(d.start))[0]; edit(d.start + m.length, d.start + m.length, ` ${uid}default`); }
            else { local.push(['default', `${uid}default`]); edit(n.start, d.start, `const ${uid}default = { default: `); edit(d.end, d.end, ' }.default;'); }
          } else { local.push(['default', `${uid}default`]); edit(n.start, d.start, `const ${uid}default = { default: (${code.slice(n.start, d.start).replace(/[^\n(]/g, '').replace(/^\($/, '(')}`); edit(d.end, n.end, code.slice(d.end, n.end).replace(/;\s*$/, '') + ') }.default;'); }
          walk(d, scopes, n, 'declaration'); return;
        }
      }
      let next = scopes;
      const push = (set, fn) => { if (set.size || fn) { next = [...scopes, set]; next.fn = fn || scopes.fn; } };
      if (isFn(n)) { const s = new Set(); for (const p of n.params) patternNames(p, s); vars(n.body, s); if (n.body.type === 'BlockStatement') lexical(n.body.body, s); if (n.type === 'FunctionExpression' && n.id) s.add(n.id.name); push(s, true); }
      else if (n.type === 'BlockStatement') push(lexical(n.body, new Set()));
      else if (n.type === 'StaticBlock') { const s = lexical(n.body, new Set()); for (const x of n.body) vars(x, s); push(s, true); }
      else if (n.type === 'SwitchStatement') push(lexical(n.cases.flatMap((c) => c.consequent), new Set()));
      else if (/^For/.test(n.type)) { const d = n.init || n.left; push(d && d.type === 'VariableDeclaration' ? lexical([d], new Set()) : new Set()); }
      else if (n.type === 'CatchClause') push(patternNames(n.param, new Set()));
      else if (n.type === 'ClassExpression' && n.id) push(new Set([n.id.name]));
      else if (n.type === 'PropertyDefinition') { if (n.computed) walk(n.key, scopes, n, 'key'); if (n.value) { const s = [...scopes]; s.fn = true; walk(n.value, s, n, 'value'); } return; }
      kids(n, (c, k) => walk(c, next, n, k));
    }
    const top = []; top.fn = false;
    kids(ast, (c, k) => walk(c, top, ast, k));
    edits.forEach((e, i) => { e[3] = i; });
    edits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[3] - b[3]);
    let out = '', at = 0; for (const [a, b, s] of edits) { out += code.slice(at, a) + s; at = b; }
    out += code.slice(at);
    return { code: out.replace(/^#!/, '//'), imports, requests, local, indirect, stars, tla, uid };
  }

  let pending = 0;                            // modules whose top-level await has not come back: exit code 13 at the end
  const U = 0, INSTANTIATED = 2, EVALUATING = 3, EVALUATED = 4, ERRORED = 5;
  const namespaces = new WeakSet(), dyn = (id, name) => (spec, options) => { try { return Promise.resolve(callbacks.dynamic(id, `${spec}`, 2, attributesOf(options), name)); } catch (e) { return Promise.reject(e); } };
  const attributesOf = (o) => { const a = { __proto__: null }; if (o?.with) for (const k of Object.keys(o.with)) a[k] = o.with[k]; return a; };

  // A module namespace looks like plain values that can't be assigned to, and yet changes. Only a Proxy can do both.
  function namespace(g) {
    const t = { __proto__: null };
    for (const k of g.keys()) Object.defineProperty(t, k, { __proto__: null, value: undefined, writable: true, enumerable: true, configurable: false });
    Object.defineProperty(t, Symbol.toStringTag, { __proto__: null, value: 'Module' }); Object.preventExtensions(t);
    const p = new RealProxy(t, { __proto__: null, get: (t, k) => { const f = g.get(k); return f ? f() : t[k]; }, set: () => false, defineProperty: () => false,
      getOwnPropertyDescriptor: (t, k) => { const f = g.get(k); return f ? { value: f(), writable: true, enumerable: true, configurable: false } : Reflect.getOwnPropertyDescriptor(t, k); } });
    namespaces.add(p); return p;
  }

  class ModuleWrap {
    constructor(url, context, source, a, b, c) {
      this.url = url; this.status = U; this.getters = new Map(); this.linked = []; this.sourceMapURL = undefined; this.sourceURL = undefined;
      const id = typeof c === 'symbol' ? c : Symbol(url);
      Object.defineProperty(this, privateSymbols.host_defined_option_symbol, { value: id, enumerable: false });
      if (Array.isArray(source)) {
        this.synthetic = a; this.cells = { __proto__: null }; this.m = { requests: [], indirect: [], stars: [], imports: new Map() };
        for (const n of source) this.getters.set(n, () => this.cells[n]);
      } else {
        const m = this.m = rewrite(source, { module: true }), u = m.uid;
        this.sourceMapURL = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(source)?.[1]; this.sourceURL = url;
        const file = url.startsWith('file://') ? decodeURIComponent(url.slice(7)) : url;
        // The first next() creates the functions and hands out the getters, the second one runs the module.
        const head = `(${m.tla ? 'async ' : ''}function* (${u}im, ${u}export, ${u}meta, ${u}import, ${u}frame) { "use strict"; ${u}export({ __proto__: null, ${m.local.map(([as, n]) => `${JSON.stringify(as)}: () => ${n}`).join(', ')} }); yield; `;
        ahead.set(file, head.length); this.make = evalGlobal(`${head}${m.code}\n})\n//# sourceURL=${file}`);
        let meta; this.meta = () => { if (!meta) { meta = { __proto__: null }; callbacks.meta(id, meta, this); } return meta; };
        this.import = dyn(id, url);
      }
      this.hasTopLevelAwait = !!this.m.tla;
    }
    getModuleRequests() { return this.m.requests.map((r) => Object.freeze({ __proto__: null, specifier: r.specifier, attributes: r.attributes, phase: 2 })); }
    link(modules) { this.linked = modules; }
    resolve(name, seen = new Set()) {           // ResolveExport of the specification: a getter, null for none, false for several
      const key = name; if (seen.has(this) && seen.has(this.url + '\0' + key)) return null; seen.add(this); seen.add(this.url + '\0' + key);
      const own = this.getters.get(name); if (own) return own;
      for (const [as, r, from] of this.m.indirect) if (as === name) { const t = this.linked[r]; return from === '*' ? () => t.getNamespace() : t.resolve(from, seen); }
      if (name === 'default') return null;
      let found = null; for (const r of this.m.stars) { const g = this.linked[r].resolve(name, seen); if (g === false) return false; if (g) { if (found && found !== g) return false; found = g; } }
      return found;
    }
    names(seen = new Set()) { if (seen.has(this)) return new Set(); seen.add(this); const s = new Set([...this.getters.keys(), ...this.m.indirect.map((x) => x[0])]); for (const r of this.m.stars) for (const n of this.linked[r].names(seen)) if (n !== 'default') s.add(n); return s; }
    instantiate() {
      const all = new Set(), visit = (w) => { if (all.has(w) || w.status !== U) return; all.add(w); w.linked.forEach(visit); }; visit(this);
      for (const w of all) if (w.make) { w.im = { __proto__: null }; w.run = w.make.call(undefined, w.im, (g) => { for (const n in g) w.getters.set(n, g[n]); }, w.meta, w.import, frames); w.run.next(); }
      for (const w of all) {
        for (const [name, [r, from]] of w.m.imports) {
          const t = w.linked[r], g = from === '*' ? () => t.getNamespace() : t.resolve(from);
          if (!g) throw new SyntaxError(g === false ? `The requested module '${w.m.requests[r].specifier}' contains conflicting star exports for name '${from}'` : `The requested module '${w.m.requests[r].specifier}' does not provide an export named '${from}'`);
          Object.defineProperty(w.im, name, { __proto__: null, get: g, set() { throw new TypeError('Assignment to constant variable.'); } });
        }
      }
      for (const w of all) w.status = INSTANTIATED;
    }
    get hasAsyncGraph() { const seen = new Set(), v = (w) => !seen.has(w) && (seen.add(w), w.hasTopLevelAwait || w.linked.some(v)); return v(this); }
    getStatus() { return this.status; } getError() { return this.error; }
    getNamespace() {
      if (this.ns) return this.ns;
      const g = new Map();
      for (const n of [...this.names()].sort()) { const f = this.resolve(n); if (f) g.set(n, f); }
      return this.ns = namespace(g);
    }
    setExport(n, v) { this.cells[n] = v; }
    body() { if (this.synthetic) this.synthetic.call(this, this); else return this.run.next(); }
    evaluateHere() {                            // No top-level await below: everything at once, dependencies first
      if (this.status === ERRORED) throw this.error; if (this.status >= EVALUATING) return;
      this.status = EVALUATING;
      try { for (const w of this.linked) w.evaluateHere(); this.body(); } catch (e) { this.status = ERRORED; this.error = e; throw e; }
      this.status = EVALUATED;
    }
    evaluateLater(path = []) {                  // With top-level await: siblings start together, a module waits for its own
      if (this.done) return path.includes(this) ? undefined : this.done;
      if (!this.hasAsyncGraph) { this.done = undefined; this.evaluateHere(); return undefined; }
      this.status = EVALUATING; let ok; this.done = new Promise((r) => { ok = r; });
      pending++; const run = (async () => { const p = [...path, this], w = this.linked.map((m) => p.includes(m) ? undefined : m.evaluateLater(p)).filter(Boolean); if (w.length) await Promise.all(w); await this.body(); this.status = EVALUATED; })();
      run.then(() => { pending--; }, (e) => { pending--; this.status = ERRORED; this.error = e; }); ok(run); this.done.catch(() => {}); return this.done;
    }
    evaluate() { if (this.status === ERRORED) return Promise.reject(this.error); if (this.hasAsyncGraph) return Promise.resolve(this.evaluateLater()); try { this.evaluateHere(); return Promise.resolve(); } catch (e) { return Promise.reject(e); } }
    evaluateSync() { this.evaluateHere(); return this.getNamespace(); }
  }
  return { get pending() { return pending; }, ModuleWrap, namespaces, dyn, rewrite,
    // `require` of a module without __esModule gives a namespace with it added (node: createRequiredModuleFacade)
    facade(wrap) { const o = wrap.getNamespace(), g = new Map(); for (const k of [...Object.keys(o), '__esModule'].sort()) g.set(k, k === '__esModule' ? () => true : () => o[k]); return namespace(g); } };
};
