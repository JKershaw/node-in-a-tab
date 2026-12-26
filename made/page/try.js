// The page for trying: a terminal with `sh` in it
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { start } from './node-in-a-tab.js';

const el = (id) => document.getElementById(id), say = (s) => { el('say').textContent = s; };
const dark = matchMedia('(prefers-color-scheme: dark)'), theme = () => dark.matches ? { background: '#17130f', foreground: '#f7ead9', cursor: '#f7ead9', selectionBackground: '#7a5a33' } : { background: '#fffdf8', foreground: '#2a2117', cursor: '#2a2117', selectionBackground: '#f3d9b8', yellow: '#8a6100', brightYellow: '#8a6100', green: '#2f6b1f', brightGreen: '#2f6b1f', cyan: '#0b6a78', brightCyan: '#0b6a78', white: '#6b6257', brightWhite: '#2a2117' };
const terminal = new Terminal({ fontSize: 16, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', cursorBlink: true, theme: theme() }), fit = new FitAddon();
terminal.loadAddon(fit); terminal.open(el('terminal')); fit.fit(); terminal.focus();
dark.addEventListener('change', () => { terminal.options.theme = theme(); });
let program; const ports = new Map();
terminal.onData((s) => program?.write(s)); terminal.onResize((s) => program?.resize(s));
new ResizeObserver(() => fit.fit()).observe(el('terminal'));

const see = (port) => { el('page').src = ports.get(port) ?? 'about:blank'; el('page').hidden = !ports.has(port); };
function showPorts() {
  if (!ports.size) { const li = document.createElement('li'); li.textContent = 'None at the moment. Try: node server.js'; return el('ports').replaceChildren(li); }
  el('ports').replaceChildren(...[...ports.keys()].map((port) => { const li = document.createElement('li'), b = document.createElement('button'); b.textContent = port; b.onclick = () => see(port); li.append(b); return li; }));
}
async function begin() {
  el('again').disabled = true;
  try {
    const runtime = globalThis.runtime = await start({ name: 'you', onStage: say });
    runtime.onPort(({ port, open, address }) => { if (open && address) { ports.delete(port); ports.set(port, address); see(port); } else if (!open) { ports.delete(port); if (el('page').src.includes(`//${port}--`)) see([...ports.keys()].at(-1)); } showPorts(); });
    await runtime.files.write('/home/you/hello.js', "const fs = require('fs');\nconsole.log(fs.readFileSync(__dirname + '/hello.txt', 'utf8').trim());\n");
    await runtime.files.write('/home/you/hello.txt', `Hello from a file. This is a program in a worker of this page.\n`);
    await runtime.files.write('/home/you/server.js', "const http = require('http');\nlet visits = 0;\nhttp.createServer((request, answer) => {\n  answer.setHeader('Content-Type', 'text/html; charset=utf-8');\n  answer.end(`<h1>Hello from a program</h1><p>Visit ${++visits}, ${request.url}</p>`);\n}).listen(3000, () => console.log('Port 3000 is open.'));\n");
    program = await runtime.run({ command: 'shell', size: { cols: terminal.cols, rows: terminal.rows } });
    program.onOutput((s) => terminal.write(s)); say('Node is running. Try: node server.js, or node hello.js'); terminal.focus();
    program.ended.then(({ code }) => { if (globalThis.runtime === runtime) say(`The shell has ended with ${code}.`); });
  } catch (e) { say(e.message); } finally { el('again').disabled = false; }
}
el('again').onclick = async () => { const old = globalThis.runtime; globalThis.runtime = undefined; program = undefined; await old?.stop(); ports.clear(); see(); showPorts(); terminal.reset(); await begin(); };
addEventListener('beforeunload', () => globalThis.runtime?.stop());
await begin();
