// node tools/stress.cjs [seconds]: many programs at once that start, print, are ended in the middle, and share files. Nothing may go wrong.
const { open } = require('./tab.cjs');
(async () => {
  const t = await open(), H = '/home/demo/', end = Date.now() + +(process.argv[2] || 40) * 1000; let n = 0, bad = 0;
  await t.write({ [H + 'w.js']: "let i=0;(function f(){while(i++<300)if(!process.stdout.write('x'.repeat(1000)))return process.stdout.once('drain',f)})()", [H + 'r.js']: "let n=0;process.stdin.on('data',d=>n+=d.length).on('end',()=>console.log(n))",
    [H + 'tree.js']: "const cp=require('child_process'),d=+process.argv[2];if(d>0){let left=2;for(let i=0;i<2;i++)cp.execFile('node',[__filename,d-1],(e,o)=>{if(e)throw e;process.stdout.write(o);if(!--left)console.log('n')})}else console.log('leaf')",
    [H + 'files.js']: "const fs=require('fs'),d=fs.mkdtempSync('/tmp/x');const w=fs.watch(d,()=>{});let l=0;for(let i=0;i<400;i++){fs.writeFileSync(d+'/'+i%30,'a'.repeat(i*37%20000));if(i%3==0)fs.renameSync(d+'/'+i%30,d+'/r'+i%7);if(i%5==0)try{fs.mkdirSync(d+'/'+'q'.repeat(300))}catch{l++}}w.close();fs.rmSync(d,{recursive:true});console.log(l)",
    [H + 'busy.js']: "const fs=require('fs');console.log('go');for(let i=0;;i++){fs.writeFileSync('/tmp/b'+i%20,'z'.repeat(i%9999));fs.rmSync('/tmp/b'+(i*7)%20,{force:true})}" });
  const jobs = [
    [{ command: 'sh', args: ['-c', 'node w.js | node r.js'] }, '300000\n'], [{ command: 'node', args: ['tree.js', '2'] }, 'leaf\nleaf\nn\nleaf\nleaf\nn\nn\n'], [{ command: 'node', args: ['files.js'] }, '80\n'],
    [{ command: 'node', args: ['-e', "const r=require('child_process').spawnSync('sh',['-c','echo a; echo b 1>&2; exit 3']);console.log(r.status,''+r.stdout,''+r.stderr)"] }, '3 a\n b\n\n'],
  ];
  const kill = () => t.page.evaluate(async () => { const p = await runtime.run({ command: 'node', args: ['busy.js'] }); await new Promise((ok) => p.onOutput(ok)); await new Promise((r) => setTimeout(r, Math.random() * 30)); await p.force(); return { out: '', code: (await p.ended).code }; });
  await Promise.all([0, 1, 2, 3].map(async (k) => { while (Date.now() < end) { const i = Math.floor(Math.random() * 5); let r, want; if (i === 4) { r = await kill(); want = ''; if (r.code !== 137) r.out = r.code; } else { r = await t.run(jobs[i][0], 20000); want = jobs[i][1]; } n++; if (r.out !== want) { bad++; if (bad < 8) console.log(i, r.code, String(r.out).slice(0, 700)); } } }));
  console.log(`${n} programs with their children, ${bad} went wrong`); await t.close(); process.exit(bad ? 1 : 0);
})();
