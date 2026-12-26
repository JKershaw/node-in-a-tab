// The page for trying: a terminal, the open ports, and a frame.
import { start } from './dist/node-in-a-tab.js';
const runtime = globalThis.runtime = await start({ name: 'user' });
const make = (tag, style) => { const e = document.createElement(tag); e.style.cssText = style; document.body.append(e); return e; };
const screen = make('pre', 'height:200px;overflow:auto;border:1px solid'), ports = make('ul', ''), frame = make('iframe', 'width:400px;height:200px');
screen.tabIndex = 0; screen.focus();
runtime.onPort(e => {
  const old = [...ports.children].find(l => l.textContent === String(e.port));
  if (!e.open) return old?.remove();
  const l = document.createElement('li'); l.textContent = e.port; l.onclick = () => { frame.src = e.address; }; ports.append(l);
  frame.src = e.address; // the port that opened last
});
const shell = await runtime.run({ command: 'shell', size: { cols: 80, rows: 20 } });
shell.onOutput(x => { screen.append(x); });
screen.onkeydown = e => {
  const named = { Enter: '\r', Backspace: '\x7f', ArrowUp: '\x1b[A' };
  const k = named[e.key] ?? (e.key.length > 1 ? '' : e.ctrlKey ? String.fromCharCode(e.key.charCodeAt(0) & 31) : e.key);
  if (k) { e.preventDefault(); shell.write(k); }
};
