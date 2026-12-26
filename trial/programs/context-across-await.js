const {AsyncLocalStorage}=require('async_hooks');const s=new AsyncLocalStorage();
s.run('A',async()=>{console.log('sync',s.getStore());setTimeout(()=>console.log('timer',s.getStore()),1);process.nextTick(()=>console.log('tick',s.getStore()));
 Promise.resolve().then(()=>console.log('then',s.getStore()));await 0;console.log('after await',s.getStore());await null;console.log('after second await',s.getStore())});
console.log('outside',s.getStore());setTimeout(()=>console.log('outside timer',s.getStore()),2);
s.run('B',async()=>{try{await Promise.reject(1)}catch{console.log('B in catch',s.getStore())}finally{await(await 0,await 1);console.log('B finally',s.getStore())}const f=async x=>await x+await x;console.log(await f(2),s.getStore());for(const x of [1,2]){await new Promise(r=>setTimeout(r,3));console.log('B loop',s.getStore())}});
s.run('C',async()=>{for(let i=0;i<3;i++){await null;console.log('C',i,s.getStore())}await s.run('D',async()=>{await 0;console.log('D',s.getStore())});console.log('C again',s.getStore())});
