process.exitCode=3;const fs=require('fs');fs.writeFileSync('x.txt','abc');fs.readFile('x.txt','utf8',(e,d)=>console.log('cb',d));
fs.promises.stat('x.txt').then(s=>console.log(s.size,s.isFile()));try{fs.readFileSync('nope')}catch(e){console.log(e.code,e.message)}
const {EventEmitter}=require('events');const {Readable}=require('stream');Readable.from(['a','b']).on('data',d=>console.log('stream',d)).on('end',()=>console.log('end'));
console.log(new URL('http://u:p@h.x:81/a/b?c#d'),require('path').join('a','..','b'),Buffer.from('aGk=','base64').toString(),Buffer.from('é').toString('hex'));
console.log(new WeakMap(), [,1], Object.create(null), new Error('boom').message, process.version, util=require('util').format('%s %d %j',1,2,{a:1}));
