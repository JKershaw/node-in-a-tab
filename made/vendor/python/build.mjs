// Makes python-3.13.1.tgz out of CPython for WASI, as it is built at https://github.com/brettcannon/cpython-wasi-build (the licence is
// Python's own):   node vendor/python/build.mjs FOLDER   where FOLDER is the unpacked python-3.13.1-wasi_sdk-24.zip
// The names that are only for a debugger are taken out of python.wasm, and the tests and tools that need a screen aren't there anyway.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFileSync } from 'node:child_process';
const from = path.resolve(process.argv[2]), here = import.meta.dirname, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'python-')), to = path.join(tmp, 'package');
const w = fs.readFileSync(path.join(from, 'python.wasm')), parts = [w.subarray(0, 8)];
for (let at = 8; at < w.length;) { const start = at, id = w[at++]; let size = 0, shift = 0, b; do { b = w[at++]; size |= (b & 127) << shift; shift += 7; } while (b & 128); at += size; if (id !== 0) parts.push(w.subarray(start, at)); }
fs.mkdirSync(path.join(to, 'bin'), { recursive: true }); fs.writeFileSync(path.join(to, 'python.wasm'), Buffer.concat(parts)); fs.cpSync(path.join(from, 'lib'), path.join(to, 'lib'), { recursive: true, filter: (f) => !/__pycache__|\.whl$/.test(f) });
fs.copyFileSync(path.join(here, 'python3.js'), path.join(to, 'bin/python3.js')); fs.copyFileSync(path.join(here, 'sitecustomize.py'), path.join(to, 'lib/python3.13/sitecustomize.py')); fs.copyFileSync(path.join(here, 'LICENSE'), path.join(to, 'LICENSE'));
execFileSync('tar', ['--sort=name', '--mtime=2024-12-04', '--owner=0', '--group=0', '--format=ustar', '-I', 'gzip -9n', '-cf', path.join(here, '../python-3.13.1.tgz'), '-C', tmp, 'package']); fs.rmSync(tmp, { recursive: true });
