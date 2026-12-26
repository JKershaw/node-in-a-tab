import def, { count, inc, later as L, readB } from './a.js';
import * as ns from './a.js';
import fs, { readFileSync } from 'node:fs';
import cj, { named, fromDefine } from 'cj';
import { star1, star2 } from './stars.js';
import path from 'path';
import { createRequire } from 'module';
import data from './data.json' with { type: 'json' };
console.log(count, def(), L(), readB()); inc(); console.log(count, ns.count, ns);
console.log(cj, named, fromDefine, star1, star2, data, typeof readFileSync, fs.existsSync('main.js'), path.sep);
{ const count = 'shadow'; const o = { count, inc }; console.log(o.count, typeof o.inc, (({ count }) => count)({ count: 5 })); }
try { count = 3 } catch (e) { console.log(e.name, e.message) }
const require = createRequire(import.meta.url);
const viaRequire = require('./a.js'); console.log(viaRequire.count === count, viaRequire === ns, viaRequire.default === def);
console.log(require('es'), require('./req.cjs'));
try { require('./tla.js') } catch (e) { console.log(e.code) }
console.log(await import('./tla.js'), import.meta.url, import.meta.filename, import.meta.dirname, this);
try { await import('./bad.js') } catch (e) { console.log(e.name, e.message) }
try { await import('./throws.js') } catch (e) { console.log(e.message, e.stack.split('\n')[1].replace(/^.*\((.*)\)|^.*at /, '$1').split('/').pop()) }
console.log((await import('./tdz1.js')).out);
