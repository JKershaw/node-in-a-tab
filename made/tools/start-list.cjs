// node tools/start-list.cjs: which files of the library ordinary small programs load. Writes them to src/start.json, for part 0 of the build.
const fs = require('fs'), path = require('path'), { open } = require('./tab.cjs'), file = path.join(__dirname, '../src/start.json');
(async () => {
  const t = await open(), show = "console.log('LIST'+JSON.stringify(process.moduleLoadList.filter(x=>x.startsWith('NativeModule ')).map(x=>x.slice(13))))", H = '/home/demo/';
  await t.write({ [H + 'a.js']: `require('child_process').spawnSync('node',['-v']);setTimeout(()=>{${show}},1)`, [H + 'b.mjs']: `import fs from 'fs';await 1;${show}`, [H + 'c.js']: `process.stdin.on('data',()=>{}).on('end',()=>{${show}});Promise.resolve().then(()=>{})` });
  const seen = new Set(JSON.parse(fs.readFileSync(file)));
  for (const o of [{ command: 'node', args: ['a.js'] }, { command: 'node', args: ['b.mjs'] }, { command: 'node', args: ['-e', show] }, { command: 'sh', args: ['-c', 'echo x | node c.js'] }, { command: 'node', args: ['a.js'], size: { cols: 80, rows: 24 } }]) {
    const r = await t.run(o), m = /LIST(\[.*\])/.exec(r.out); if (!m) throw new Error(r.out); for (const id of JSON.parse(m[1])) if (!/^internal\/deps\/(?!acorn\/acorn\/)/.test(id)) seen.add(id);
  }
  fs.writeFileSync(file, JSON.stringify([...seen].sort(), null, 1)); console.log(seen.size, 'files'); await t.close(); process.exit(0);
})();
