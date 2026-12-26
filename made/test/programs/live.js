const fs=require('fs');
fs.writeFileSync('/tmp/L1.mjs',`import {n,inc,set,o,arr,k as kk} from './L2.mjs';import * as ns from './L2.mjs';import d,{dset} from './L3.mjs';import {readFile} from 'fs';import fs,{syncBuiltinESMExports} from 'module';
console.log(n,ns.n);inc();console.log(n,ns.n);set(9);console.log(n,o,arr);const f=()=>n;set(1);console.log(f(),kk);dset();console.log(typeof d,d());
import {createRequire} from 'module';const f2=createRequire('/tmp/x')('fs');const old=f2.readFile;f2.readFile=()=>'mine';syncBuiltinESMExports();console.log(readFile());f2.readFile=old;
try{n=3}catch(e){console.log(e.message)}try{[n]=[3]}catch(e){console.log(e.message)}try{n++}catch(e){console.log(e.message)}
import {even} from './L4.mjs';console.log(even(10));import {E} from './L5.mjs';console.log(E.A);`);
fs.writeFileSync('/tmp/L2.mjs',`export let n=0,o,arr;export const inc=()=>{n++;return n};export function set(v){ n=v; ({o}={o:v}); [arr=1]=[]; let k2=n+=0; { let n=5; n=6; } for (k of [1,2]); } export var k;`);
fs.writeFileSync('/tmp/L3.mjs',`export default function d(){return 1}; export const dset=()=>{d=()=>2}`);
fs.writeFileSync('/tmp/L4.mjs',`import {odd} from './L4b.mjs';export function even(n){return n===0||odd(n-1)}; try{odd.x}catch(e){console.log(e.message)}`);
fs.writeFileSync('/tmp/L4b.mjs',`import {even,late} from './L4.mjs';import './L4.mjs';export function odd(n){return n!==0&&even(n-1)};try{console.log(typeof late)}catch(e){console.log(e.message)};`.replace(',late',''));
fs.writeFileSync('/tmp/L5.mjs',`export var E;(function(E){E[E.A=1]='A'})(E||(E={}));`);
import('/tmp/L1.mjs');
