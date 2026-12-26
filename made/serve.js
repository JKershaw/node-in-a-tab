// Serves dist/ with the page for trying it: node serve.js, on PORT or 3000. The page is at / and the folder at /dist/.
// At the addresses of the ports, http://PORT--NAME.localhost, there are only a small page and a service worker.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const dist = path.join(import.meta.dirname, 'dist'), port = Number(process.env.PORT || 3000);
const types = { '.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8' };
// Programs live at an address of their own, and the module of a relay that lies in dist/ is loaded from there. So it has to be allowed
const isolated = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless', 'Access-Control-Allow-Origin': '*' }, framed = { ...isolated, 'Cross-Origin-Resource-Policy': 'cross-origin' };
const server = http.createServer((q, s) => {
  const ofPort = /^\d+--[^.]+\.localhost(:\d+)?$/i.test(q.headers.host ?? ''), extra = ofPort ? framed : isolated;
  let p; try { p = path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)); } catch { s.writeHead(400, extra); return s.end(); }
  if (ofPort) p = path.join(dist, 'pages', p === '/node-in-a-tab.sw.js' ? p : 'node-in-a-tab.html'); else p = path.join(dist, p.replace(/^\/dist(?=\/|$)/, ''));
  if (p !== dist && !p.startsWith(dist + path.sep)) { s.writeHead(404, extra); return s.end(); }
  if (p.endsWith(path.sep) || p === dist) p = path.join(p, 'index.html');
  fs.stat(p, (e, st) => {
    if (e || !st.isFile()) { s.writeHead(404, { ...extra, 'Content-Type': 'text/plain' }); return s.end('Not found'); }
    const tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`, head = { ...extra, 'Content-Type': types[path.extname(p)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: tag };
    if (q.headers['if-none-match'] === tag) { s.writeHead(304, head); return s.end(); }
    s.writeHead(200, { ...head, 'Content-Length': st.size }); if (q.method === 'HEAD') return s.end(); fs.createReadStream(p).pipe(s);
  });
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Choose another one: PORT=3001 node serve.js` : e.message); process.exit(1); });
server.listen(port, () => console.log(`Node in a tab: http://localhost:${port}`));
