const util=require('util');const fs=require('fs');
console.log('hello', {a:1,b:[1,2,{c:new Map([['x',new Set([1])]])}],d:new Date(0),e:/x/g,f(){},g:class A{},h:null,u:undefined,s:Symbol('q'),n:10n,buf:Buffer.from('hi')});
console.log(util.inspect(new Proxy({a:1},{}),{showProxy:true}), typeof fs.readFileSync);
