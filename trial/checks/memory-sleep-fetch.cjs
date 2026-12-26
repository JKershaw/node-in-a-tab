// node memory-sleep-fetch.cjs : what Chromium does with growing shared memory, sleeping workers, terminate() and fetch
const http=require('http'),fs=require('fs');const {chromium}=require('playwright');
const iso={'cross-origin-opener-policy':'same-origin','cross-origin-embedder-policy':'credentialless'};
const files={
'/':['text/html','<!doctype html>'],
'/mem.js':['text/javascript',`onmessage=({data:{sab,op,n}})=>{const u=new Uint8Array(sab);
 if(op=='see'){const before=u.length;postMessage('ready');const i=new Int32Array(sab,0,1);Atomics.wait(i,0,0);postMessage({before,after:u.length,bl:sab.byteLength,last:u[u.length-1]})}
 if(op=='grow'){let ok=0,lost=0;for(let k=0;k<n;k++){const want=sab.byteLength+65536;try{sab.grow(want);ok++}catch(e){lost++}}postMessage({ok,lost})}
 if(op=='speed'){const out={};for(const [name,b] of [['growable',sab],['fixed',new SharedArrayBuffer(1<<26)]]){const v=new Uint8Array(b),i32=new Int32Array(b);const d=new Uint8Array(4096);let t=performance.now();for(let k=0;k<100000;k++)d.set(v.subarray(k*64,k*64+4096));out[name+' copy 4KB us']=(performance.now()-t)/100;
  let s=0;t=performance.now();for(let k=0;k<2e7;k++)s+=i32[k&0xfffff];out[name+' read int ns']=(performance.now()-t)/20;t=performance.now();for(let k=0;k<5e6;k++)Atomics.load(i32,k&0xfffff);out[name+' atomic load ns']=(performance.now()-t)/5}postMessage(out)}}`],
'/kernel.js':['text/javascript',`const kids={};let sh;onmessage=e=>{const m=e.data;if(m.sab)sh=m.sab;if(m.start)start(m.start,m.ctl)};
 function start(name,ctl){const w=new Worker('/prog.js?'+name);kids[name]=w;w.onmessage=e=>{const m=e.data;if(m.spawn){start(m.spawn,ctl)}else if(m.port){m.port.onmessage=x=>{if(x.data.spawn)start(x.data.spawn,ctl)}}else postMessage({from:name,...m})};w.postMessage({ctl})}`],
'/prog.js':['text/javascript',`const name=location.search.slice(1);onmessage=({data:{ctl}})=>{const i=new Int32Array(ctl);const T=()=>performance.timeOrigin+performance.now();
 if(name=='A'||name=='Aport'||name=='Aself'){const t=T();if(name=='A')postMessage({spawn:'B'});else if(name=='Aport'){const c=new MessageChannel;postMessage({port:c.port2},[c.port2]);c.port1.postMessage({spawn:'B'})}else{const w=new Worker('/prog.js?B');w.postMessage({ctl})}
  const r=Atomics.wait(i,0,0,4000);postMessage({slept:r,ms:Math.round(T()-t),got:i[1]});Atomics.store(i,0,0)}
 if(name=='B'){postMessage({out:'text from B, sent before it sleeps for ever'});i[1]=42;Atomics.store(i,0,1);Atomics.notify(i,0);Atomics.wait(i,5,0)}
 if(name=='loop'){for(;;)Atomics.add(i,8,1)} if(name=='catcher'){for(;;){try{for(;;)Atomics.add(i,8,1)}catch{}finally{for(;;)Atomics.add(i,8,1)}}}}`]};
const srv=http.createServer((q,s)=>{const f=files[q.url.split('?')[0]];const o=q.headers.origin;
 if(q.url=='/x/redir'){s.writeHead(302,{location:'/x/end','access-control-allow-origin':'*'});return s.end()}
 if(q.url=='/x/end'){s.writeHead(200,{'access-control-allow-origin':'*','x-custom':'1','etag':'"q"','set-cookie':'a=1','content-type':'text/plain',date:'Mon'});return s.end('end')}
 if(q.url=='/x/refuses'){s.writeHead(200);return s.end('no')}
 if(!f){s.writeHead(404);return s.end()}s.writeHead(200,{'content-type':f[0],...iso});s.end(f[1])}).listen(4200,async()=>{
 const b=await chromium.launch();const p=await b.newPage();console.log(b.version());await p.goto('http://localhost:4200/');
 const T=async(n,f,a)=>{try{console.log(n,JSON.stringify(await Promise.race([p.evaluate(f,a),new Promise((_,j)=>setTimeout(()=>j(Error('timeout 15s')),15000))])))}catch(e){console.log(n,'FAILED',e.message.slice(0,300))}};
 await T('2GB max',()=>{const o={};for(const m of [2**31-65536,2**31,2**32])try{const s=new SharedArrayBuffer(1<<20,{maxByteLength:m});o[m]='ok '+s.growable}catch(e){o[m]=String(e)}return o});
 await T('see growth',async()=>{const sab=new SharedArrayBuffer(1<<20,{maxByteLength:2**31});const ws=[];for(let i=0;i<8;i++){const w=new Worker('/mem.js');w.postMessage({sab,op:'see'});await new Promise(r=>w.onmessage=r);ws.push(w)}
  const u=new Uint8Array(sab);const t=performance.now();sab.grow(1<<30);const g=performance.now()-t;u[u.length-1]=7;const rs=ws.map(w=>new Promise(r=>w.onmessage=e=>r(e.data)));await new Promise(r=>setTimeout(r,50));Atomics.store(new Int32Array(sab,0,1),0,1);Atomics.notify(new Int32Array(sab,0,1),0);const x=await Promise.all(rs);ws.forEach(w=>w.terminate());return{growMs:g,first:x[0],same:x.every(y=>y.after===2**30&&y.last===7)}});
 await T('grow race',async()=>{const sab=new SharedArrayBuffer(65536,{maxByteLength:2**31});const ws=[1,2,3,4].map(()=>new Worker('/mem.js'));const r=await Promise.all(ws.map(w=>new Promise(r=>{w.onmessage=e=>r(e.data);w.postMessage({sab,op:'grow',n:2000})})));ws.forEach(w=>w.terminate());return{r,end:sab.byteLength/65536}});
 await T('speed',async()=>{const sab=new SharedArrayBuffer(1<<26,{maxByteLength:2**31});const w=new Worker('/mem.js');return new Promise(r=>{w.onmessage=e=>{w.terminate();r(e.data)};w.postMessage({sab,op:'speed'})})});
 await T('fill to 2GB',()=>{const sab=new SharedArrayBuffer(1<<20,{maxByteLength:2**31});try{sab.grow(2**31);const u=new Uint8Array(sab);for(let i=0;i<u.length;i+=1<<28)u[i]=1;return 'grown '+u.length}catch(e){return String(e)}});
 await T('many reservations',()=>{let n=0;const k=[];try{for(;n<200;n++)k.push(new SharedArrayBuffer(65536,{maxByteLength:2**31}))}catch(e){return n+' then '+e}return n+' ok'});
 await T('wasm memory shared 2GB',()=>{const m=new WebAssembly.Memory({initial:16,maximum:32768,shared:true});const u=new Uint8Array(m.buffer);m.grow(100);return{old:u.length,now:m.buffer.byteLength}});
 await T('shared views in browser calls',async()=>{const u=new Uint8Array(new SharedArrayBuffer(8));const o={};for(const [n,f] of [['TextDecoder',()=>new TextDecoder().decode(u)],['encodeInto',()=>new TextEncoder().encodeInto('ab',u)],['random',()=>crypto.getRandomValues(u)],['Blob',()=>new Blob([u])],['Response',()=>new Response(u)],['wasm compile',()=>{new WebAssembly.Module(u)}]])try{f();o[n]='ok'}catch(e){o[n]=String(e).slice(0,110)}try{await crypto.subtle.digest('SHA-1',u);o.digest='ok'}catch(e){o.digest=String(e).slice(0,90)}return o});
 const spawn=(who,busy)=>T(`spawnSync ${who}${busy?' with the page busy':''}`,async({who,busy})=>{const k=new Worker('/kernel.js');const ctl=new SharedArrayBuffer(64);const got=[];const done=new Promise(r=>k.onmessage=e=>{got.push(e.data);if(e.data.slept)setTimeout(()=>{k.terminate();r()},100)});
  k.postMessage({start:'loopless'});await new Promise(r=>setTimeout(r,300));k.postMessage({start:who,ctl});if(busy){await new Promise(r=>setTimeout(r,2));const t=performance.now();while(performance.now()-t<3000);}await done;return got},{who,busy});
 await spawn('A');await spawn('A',true);await spawn('Aport');await spawn('Aself');
 for(const n of ['loop','catcher'])await T('terminate '+n,async n=>{const w=new Worker('/prog.js?'+n);const ctl=new SharedArrayBuffer(64),i=new Int32Array(ctl);w.postMessage({ctl});await new Promise(r=>setTimeout(r,300));const t=performance.now();w.terminate();const a=i[8];let last=a,at=t;while(performance.now()-t<3000){await new Promise(r=>setTimeout(r,1));if(i[8]!=last){last=i[8];at=performance.now()}}return{ranOnMs:at-t,counted:a>0}},n);
 await T('fetch across origins',async()=>{const u='http://127.0.0.1:4200/x/';const o={};let r=await fetch(u+'redir',{redirect:'manual'});o.manual=[r.type,r.status,[...r.headers].length];r=await fetch(u+'redir');o.followed=[r.status,r.redirected,[...r.headers].map(x=>x[0])];try{await fetch(u+'refuses')}catch(e){o.refuses=String(e)}try{await fetch('http://127.0.0.1:1/')}catch(e){o.nobody=String(e)}
  const h=async x=>{try{const r=await fetch(x,{mode:'no-cors',method:'HEAD'});return r.type}catch(e){return String(e)}};o.noCors={refuses:await h(u+'refuses'),nobody:await h('http://127.0.0.1:1/')};return o});
 await b.close();srv.close()});
