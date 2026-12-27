// Tools in machine code that have a version for the browser as well, and that version is used without anybody asking for it (layer.md).
// `install` below is a file in the tab. It fetches such a version from the registry once, with npm, into npm's cache. Started as a
// program it is esbuild: exec.js starts it where the program of @esbuild/linux-x64 would be started. rollup and lightningcss are
// loaded and not started, so for them process.dlopen asks it (layer/system.js).
import { toText, S_IFMT, S_IFREG } from './files.js';

export const WASM = '/usr/lib/node-in-a-tab/wasm.js';
// The packages that hold a .node file, with what stands in their place: the tool, the package and its file
export const STANDS = { __proto__: null, '@rollup/rollup-linux-x64-gnu': ['rollup', '@rollup/wasm-node', 'dist/native.js'], 'lightningcss-linux-x64-gnu': ['lightningcss', 'lightningcss-wasm', 'wasm-node.cjs'] };

// Runs in a program of the tab, and is written there as text. So it can use nothing from outside of it
function install(require, module) {                        // both are handed in, so that the build takes none of this for its own
  'use strict';
  const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
  module.exports = (name, version, tool) => {
    const usual = path.join(require('node:os').homedir(), '.npm'), cache = process.env.npm_config_cache || usual;
    const at = path.join(cache, '_wasm', `${name.replace('/', '+')}@${version}`), there = (d) => fs.existsSync(path.join(d, 'node_modules', name, 'package.json'));
    if (!there(at)) {
      const part = `${at}.part-${process.pid}`, env = { ...process.env }; for (const k in env) if (/^npm_config_(global|location|workspaces?|include_workspace_root)$/i.test(k)) delete env[k];
      fs.rmSync(part, { recursive: true, force: true }); fs.mkdirSync(part, { recursive: true });
      try {
        execFileSync('/usr/bin/npm', ['install', `${name}@${version}`, '--prefix', part, ...(cache === usual ? [] : ['--cache', cache]), '--no-save', '--no-package-lock', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--loglevel=error'], { cwd: part, env, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
        if (!there(at)) fs.renameSync(part, at);
      } catch (e) {
        if (!there(at)) throw new Error(`${tool} can't start: ${name}@${version}, its version for the browser, could not be fetched. ${String(e.stderr || e.message).trim().split('\n').slice(0, 3).join(' ')}`);
      } finally { fs.rmSync(part, { recursive: true, force: true }); }
    }
    return path.join(at, 'node_modules', name);
  };
  if (require.main !== module) return;
  const [version, ...rest] = process.argv.slice(2);
  let bin; try { bin = path.join(module.exports('esbuild-wasm', version, 'esbuild'), 'bin/esbuild'); } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(1); }
  process.stdout; process.stderr;                           // made before it replaces fs.writeSync, or what goes into a file is lost
  process.argv = [process.argv[0], bin, ...rest]; require(bin);
}
export const SCRIPT = `// Made by Node in a tab: src/machine.js\n(${install})(require, module);\n`;

// The version, if this program in machine code is esbuild's: in @esbuild/linux-x64, or what esbuild's install has put in the place of
// its own bin/esbuild
export function esbuildVersion(sys, file) {
  const top = /^(.*)\/bin\/esbuild$/.exec(sys.realpath(file))?.[1]; if (!top) return undefined;
  try {
    if ((sys.stat(`${top}/package.json`).mode & S_IFMT) !== S_IFREG) return undefined;
    const fd = sys.open(`${top}/package.json`, 0), b = new Uint8Array(1 << 16); let n; try { n = sys.read(fd, b, 0, b.length, 0); } finally { sys.close(fd); }
    const { name, version } = JSON.parse(toText(b.subarray(0, n)));
    return (name === 'esbuild' || name === '@esbuild/linux-x64') && /^\d+\.\d+\.\d+[\w.+-]*$/.test(version) ? version : undefined;
  } catch { return undefined; }
}

// npm as the registry gives it takes packages for our processor only. These two files of it are changed when it is unpacked
export const NPM = {
  // Packages for wasm32 as well, unless somebody has named a processor
  'node_modules/npm-install-checks/lib/index.js': ['const cpuOk = target.cpu ? checkList(cpu, target.cpu) : true', "const cpuOk = target.cpu ? checkList(cpu, target.cpu) || (!environment.cpu && [].concat(target.cpu).includes('wasm32')) : true"],
  // And no machine code that is in somebody's optionalDependencies, except where something stands in its place: it would be megabytes for nothing
  'node_modules/@npmcli/arborist/lib/arborist/build-ideal-tree.js': ["      if (node.optional && !node.inert) {\n        // Mark any optional packages we can't install as inert.", `      if (node.optional && !node.inert && !cpu && !os && String(node.package.cpu) === 'x64' && String(node.package.os) === 'linux' && [...node.edgesIn].every((e) => e.optional) &&
          !${JSON.stringify(['@esbuild/linux-x64', ...Object.keys(STANDS)])}.includes(node.packageName)) {
        for (const each of optionalSet(node)) {
          each.inert = true
        }
      }
      if (node.optional && !node.inert) {
        // Mark any optional packages we can't install as inert.`],
  // What was downloaded isn't part of anybody's work, so it isn't in the home folder, which is what gets saved. A cache that somebody has
  // named stays where they said. npm tells what it starts where its cache is, also if nobody has named one, so that doesn't count as naming
  'node_modules/@npmcli/config/lib/index.js': ['    this.#flatOptions.nodeBin = this.execPath\n', `    if (!['builtin', 'global', 'user', 'project', 'cli'].some((w) => Object.hasOwn(this.data.get(w).data, 'cache')) &&
        this.#flatOptions.cache === join(require('node:os').homedir(), '.npm', '_cacache')) this.#flatOptions.cache = '/tmp/.npm/_cacache'
    this.#flatOptions.nodeBin = this.execPath
`],
  // When npm last asked for a newer npm is noted beside its cache. It stays at home, or it would ask and tell every time
  'lib/cli/update-notifier.js': ["resolve(npm.flatOptions.cache, '../_update-notifier-last-checked')", "resolve(npm.cache, '_update-notifier-last-checked')"],
};
