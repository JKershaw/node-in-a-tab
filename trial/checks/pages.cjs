// node pages.cjs 0.9 : a frame on PORT--NAME.localhost behind a service worker: isolation headers, cookies, and 44 s of idleness.
// Starts Chromium without a debugger, since that would keep the service worker alive. The number is minutes.
const http=require('http'),fs=require('fs'),cp=require('child_process');const {chromium}=require('playwright');
const t0=Date.now();const MIN=+process.argv[2]||9;
const log=(...a)=>{const s=((Date.now()-t0)/1000).toFixed(1)+' '+a.join(' ');console.log(s)};
const iso={'cross-origin-opener-policy':'same-origin','cross-origin-embedder-policy':'credentialless'};
const desk=`<script>
const rep=m=>fetch('/rep?'+encodeURIComponent(m));
rep('desk isolated='+crossOriginIsolated);
const app=(n)=>'<script>const rep=m=>fetch("/__rep?"+encodeURIComponent(m));rep("'+n+' loaded isolated="+crossOriginIsolated+" cookie=["+document.cookie+"]");</'+'script>'+n;
function kernel(port){port.onmessage=e=>{const {id,url,cookie}=e.data;const u=new URL(url);
 const p=e.ports[0];const H={'content-type':'text/html','cross-origin-embedder-policy':'credentialless'};
 if(u.pathname=='/noCorp'){p.postMessage({headers:H});p.postMessage({data:app('noCorp')});p.postMessage({end:1})}
 else if(u.pathname=='/corp'){p.postMessage({headers:{...H,'cross-origin-resource-policy':'cross-origin','set-cookie':'sid=1; Path=/'}});p.postMessage({data:app('corp')+STREAM});p.postMessage({end:1})}
 else if(u.pathname=='/again'){p.postMessage({headers:H});p.postMessage({data:'request cookie seen by SW=['+cookie+']'});p.postMessage({end:1})}
 else if(u.pathname.startsWith('/s')){const ms=+u.pathname.slice(2)*1000;p.postMessage({headers:H});let n=0;setInterval(()=>p.postMessage({data:'c'+(n++)+' '}),ms)}
}}
const STREAM='<script>('+${JSON.stringify(String(function(){
 async function s(sec){let n=0;const t=Date.now();try{const r=await fetch('/s'+sec);const rd=r.body.getReader();for(;;){const x=await rd.read();if(x.done){rep('stream'+sec+' ended after '+n+' at '+(Date.now()-t)/1000);break}n++;if(sec>60||n%12==0)rep('stream'+sec+' chunk '+n)}}catch(e){rep('stream'+sec+' BROKE after '+n+' chunks, '+(Date.now()-t)/1000+'s: '+e)}}
 
for(const at of [44000,45000])setTimeout(async()=>{const t=performance.now();const r=await(await fetch('/again')).text();rep('after '+at/1000+' s idle: '+r+' in '+Math.round(performance.now()-t)+' ms')},at);
 setTimeout(async()=>rep('second request: '+await(await fetch('/again')).text()+' document.cookie=['+document.cookie+']'),1500);
}))}+')()</'+'script>';
addEventListener('message',e=>{if(e.data=='want'){const c=new MessageChannel;kernel(c.port1);e.source.postMessage('port',{targetOrigin:'*',transfer:[c.port2]})}
 if(e.data=='ready'){for(const p of ['noCorp','corp']){const f=document.createElement('iframe');f.src='http://5000--demo.localhost:4100/'+p;document.body.append(f)}}});
</script><body><iframe src="http://5000--demo.localhost:4100/__small"></iframe>`;
const small=`<script>(async()=>{const rep=m=>fetch("/__rep?"+encodeURIComponent(m));
rep('small page isolated='+crossOriginIsolated);
await navigator.serviceWorker.register('/__sw.js');await navigator.serviceWorker.ready;
if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.oncontrollerchange=r);
const give=()=>parent.postMessage('want','*');let first=1;
onmessage=e=>{if(e.data=='port'){navigator.serviceWorker.controller.postMessage('port',[e.ports[0]]);if(first){first=0;parent.postMessage('ready','*')}}};
navigator.serviceWorker.onmessage=e=>{rep('SW asks for its port again');give()};give();
})()</script>`;
const sw=`const id=Math.random().toString(36).slice(2,6);fetch('/__rep?SW+instance+'+id+'+starts');
let port,wait=[];oninstall=()=>skipWaiting();onactivate=e=>e.waitUntil(clients.claim());
onmessage=e=>{port=e.ports[0];wait.splice(0).forEach(f=>f())};
async function need(){if(port)return;const p=new Promise(r=>wait.push(r));for(const c of await clients.matchAll())c.postMessage('need');await p}
onfetch=e=>{const u=new URL(e.request.url);if(u.pathname.startsWith('/__'))return;
e.respondWith((async()=>{await need();const c=new MessageChannel;port.postMessage({url:e.request.url,cookie:e.request.headers.get('cookie')},[c.port2]);
return new Promise(res=>{let ctl;const body=new ReadableStream({start(x){ctl=x}});c.port1.onmessage=m=>{const d=m.data;if(d.headers)res(new Response(body,{headers:d.headers}));else if(d.end)ctl.close();else ctl.enqueue(new TextEncoder().encode(d.data))}})})())}`;
const srv=http.createServer((q,s)=>{const u=decodeURIComponent(q.url.replace(/\+/g,' '));
 if(/^\/(__)?rep\?/.test(u)){log(u.slice(u.indexOf('?')+1));return s.end()}
 if(q.headers.host.startsWith('localhost')){s.writeHead(200,{'content-type':'text/html',...iso});return s.end(desk)}
 if(u=='/__sw.js'){s.writeHead(200,{'content-type':'text/javascript','service-worker-allowed':'/',...iso});return s.end(sw)}
 if(u=='/__small'){s.writeHead(200,{'content-type':'text/html','cross-origin-embedder-policy':'credentialless','cross-origin-resource-policy':'cross-origin'});return s.end(small)}
 s.writeHead(404);s.end()}).listen(4100,()=>{
 const exe=chromium.executablePath();log(exe);
 const c=cp.spawn(exe,['--headless=new','--no-sandbox','--user-data-dir='+fs.mkdtempSync('/tmp/trial-pages-'),'--enable-logging=stderr','http://localhost:4100/'],{stdio:['ignore','ignore','pipe']});
 c.stderr.on('data',d=>{for(const l of String(d).split('\n'))if(/CONSOLE|DevTools/.test(l))log('console:',l.slice(0,300))});
 setTimeout(()=>{c.on("exit",()=>process.exit());c.kill()},MIN*60000)});
