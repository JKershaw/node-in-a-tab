require('fs').writeFileSync(__dirname+'/fnx.mjs','export default 5');
const f=new Function('m','return import(m)');f('./fnx.mjs').then(m=>console.log(m.default));
console.log(f.toString().includes('import'),f.name,Function===(()=>{}).constructor,f instanceof Function,Function('a','b','return a+b')(1,2),class A extends Function{}.name,Function.name,Function.length,typeof Function, Object.getPrototypeOf(async()=>{}).constructor.name);
console.log(Function);class B extends Function{constructor(){super('return 7')}};console.log(new B()(),new B() instanceof B);
try{new Function('a b')}catch(e){console.log(e.name)}
