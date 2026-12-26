import * as fs from 'node:fs'; import path, {join as J} from 'path';
try { fs.nothing(1) } catch (e) { console.log(e.message) }
try { J.x.y() } catch (e) { console.log(e.message) }
try { path.nope() } catch (e) { console.log(e.message) }
import {undef} from './u.mjs'; try { undef() } catch (e) { console.log(e.message) } try { undef.x } catch (e) { console.log(e.message) } try { undef`a` } catch (e) { console.log(e.message) } try { new undef() } catch (e) { console.log(e.message) } try { undef = 3 } catch (e) { console.log(e.message) }
try { [...undef] } catch (e) { console.log(e.message) } try { const {a} = undef } catch (e) { console.log(e.message) } try { undef?.() ; undef.a.b() } catch (e) { console.log(e.message) }
try { fs.x.y.z } catch (e) { console.log(e.message) }  try { await fs.nope() } catch (e) { console.log(e.message) } console.log(typeof fs.readFileSync);
