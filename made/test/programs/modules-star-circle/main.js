import * as A from './a.js'; import {b} from './a.js'; import * as B from './b.js'; console.log(A,b,B); try{await import('./x.js')}catch(e){console.log(e.message)}
