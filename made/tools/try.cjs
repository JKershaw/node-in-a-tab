// node tools/try.cjs FILE.js [arguments]: runs a program of this computer in a tab. -c 'COMMAND' runs it in sh. COMPARE=path/to/node shows both.
const fs = require('fs'), path = require('path'), { open } = require('./tab.cjs');
(async () => {
  const t = await open(); let failed = 0;
  try {
    const a = process.argv.slice(2), jobs = a[0] === '-c' ? [{ command: 'sh', args: ['-c', a[1]] }] : process.env.COMPARE ? a.map((f) => ({ file: f })) : [{ file: a[0], args: a.slice(1) }];
    for (const j of jobs) {
      if (j.file) { await t.page.evaluate(async () => { await runtime.files.remove('/home/demo'); await runtime.files.makeFolder('/home/demo'); }); const s = fs.statSync(j.file), dir = s.isDirectory(); const l = dir ? fs.readdirSync(j.file, { recursive: true }).filter((n) => fs.statSync(path.join(j.file, n)).isFile()) : [path.basename(j.file)]; const f = {}; if (!dir && fs.existsSync(path.join(path.dirname(j.file), 'x.txt'))) f['/home/demo/x.txt'] = fs.readFileSync(path.join(path.dirname(j.file), 'x.txt'), 'utf8'); for (const n of l) f['/home/demo/' + n] = fs.readFileSync(dir ? path.join(j.file, n) : j.file, 'utf8'); await t.write(f); j.command = 'node'; j.args = ['/home/demo/' + (dir ? 'main.js' : l[0]), ...(j.args ?? [])]; }
      const t0 = Date.now(), r = await t.run({ command: j.command, args: j.args });
      if (process.env.COMPARE) { const main = fs.statSync(j.file).isDirectory() ? path.join(j.file, 'main.js') : j.file, at = path.dirname(path.resolve(main)); const x = require('child_process').spawnSync(process.env.COMPARE, [path.resolve(main)], { cwd: at, encoding: 'utf8' }); const same = (s) => s.replaceAll(at, '/home/demo').replace(/^    at (Module\.|node:|Function\.|Object\.\.js|wrapModuleLoad|TracingChannel|new |async |loadESM).*\n/gm, ''); const real = same(x.stdout + x.stderr), here = same(r.out), sort = (s) => s.split('\n').sort().join('\n'); const ok = sort(real) === sort(here) && x.status === r.code; if (!ok) failed++; console.log(`${path.basename(j.file)}: ${ok ? 'same' : `DIFFERENT (${x.status}, ${r.code})\n--- Node\n${real}--- here\n${here}`}`); } else { process.stdout.write(r.out); console.error(`[exit ${r.code}, ${Date.now() - t0} ms]`); }
    }
  } finally { await t.close(); } process.exitCode = failed ? 1 : 0;
})();
