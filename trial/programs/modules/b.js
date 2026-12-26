import def, { count, inc } from './a.js';
import * as self from './a.js';
export const early = typeof inc + ' ' + typeof def;      // functions are there before a.js has run
let t; try { t = count } catch (e) { t = e.name + ': ' + e.message }
export const b = `b(${early}; ${t})`;
export const seesA = () => `count in b: ${count} ${self.count}`;
