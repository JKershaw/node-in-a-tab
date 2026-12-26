const {AsyncLocalStorage:A}=require('async_hooks');const s=new A();const {pipeline}=require('stream/promises');const {Readable}=require('stream');const ev=require('events');
s.run(1,async()=>{await pipeline(Readable.from([1,2]),async function*(src){for await(const x of src){console.log('in',s.getStore());yield String(x)}},async(src)=>{for await(const x of src)console.log('sink',s.getStore())});console.log('after',s.getStore());
for await(const x of require('timers/promises').setInterval(1,5)){console.log('iv',s.getStore());break}
await require('fs/promises').readFile(__filename).then(()=>console.log('fs',s.getStore()));});
