# The layer under Node's library

In real Node, the library reaches everything outside JavaScript through one function, `internalBinding(NAME)`, and gets an object with functions and numbers. There are about sixty names. We make those objects.

- The library is taken from the `lib` folder of Node 24's source, exactly as it is, and starts in the order in which Node starts it: `internal/per_context`, `internal/bootstrap/realm`, `internal/bootstrap/node`, what is right for a main thread, and then the main script. Its licence, MIT, goes along with it.
- If a line of it can't run in a browser, the change is made while building, by a rule that names the file and the reason. The list of these rules is short, and it is read before every new version of Node. Nobody edits the library.
- The shape of each object is what the library expects, down to the order of the numbers in the arrays that both sides share. What counts is Node's C++ in the folder `src`, and never a guess from an error message.
- What the library reads or calls while it loads is answered as Node would, even if there is nothing behind it, since npm loads far more than it uses. Only what a program itself asks for fails, with `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM` and the name of what was wanted.
- What every program loads is built into one file, and the rest into others that are fetched when something in them is needed. So an empty program takes little time and room.

What stands behind the most important names:

| Name | What we put there |
| --- | --- |
| `fs`, `fs_dir`, `fs_event_wrap` | Our [files](files.md) |
| `process_wrap`, `spawn_sync`, `pipe_wrap`, `tty_wrap`, `tcp_wrap`, `signal_wrap`, `stream_wrap` | The [kernel](kernel.md). `uv` gives the same error numbers and names as on Linux |
| `timers`, `task_queue`, `async_wrap` | The order that Node promises: `nextTick`, then promises, then the next timer or event. It has to be exact, because programs rely on it. A browser doesn't carry `AsyncLocalStorage` over an `await`, so each `await` in a program is rewritten when it is loaded |
| `contextify`, `modules`, `module_wrap` | `require` compiles with `eval`, with our own beginning on the program's first line, so that no line moves. `import()` in it goes to Node's loader and not to the browser's. Modules with `import` have live bindings, may import each other in a circle, and can be `require`d, as Node 24 allows |
| `buffer`, `string_decoder`, `encoding_binding`, `url` | Plain JavaScript and what the browser has |
| `http_parser` | Node brings its own parser as WebAssembly, inside `undici` |
| `crypto` | Random numbers, and `createHash` and `createHmac` with md5, sha1, sha256, sha384 and sha512, from version 1 on, because nearly everything needs them. The rest from version 5 on |
| `zlib` | A finished library that works in pieces as zlib does, with the same results for each kind of flush. From version 3 on, and Brotli from version 4 on |
| `wasi` | All of `node:wasi`, version `preview1`, on our [files](files.md): arguments, environment, folders handed in, reading, writing and listing, clocks and random numbers. Its memory may be shared between the threads of `worker_threads`. From version 6 on |

## Tools in machine code

Many tools for building web pages are programs in machine code, and can't run here. The common ones have a version for the browser as well, and that one is used without anybody asking for it. From version 6 on.

- npm takes packages made for the processor `wasm32` beside those for ours, so that `rolldown`, and with it Vite 8, finds `@rolldown/binding-wasm32-wasi` by itself. Measured on 26 December 2026: with that package there, the only thing it lacked was `node:wasi`.
- Packages that are only for our own `linux` and `x64` are machine code, and those in somebody's `optionalDependencies` aren't fetched. They would be megabytes for nothing: 143 of them for Next.js alone. Left as they are: the ones below, in whose place something else stands, and everything when somebody has named a processor or a system.
- What npm downloads is kept in `/tmp/.npm`, and not in the home folder. So it is there for the next install, and isn't in what `save` gives: Next.js left 231 MB there beside the 200 of the project itself. What `npx` has installed, and the tools for the browser below, stay in the home folder's `.npm`. A cache that somebody has named is where they said.
- Starting the program in `@esbuild/linux-x64` starts `esbuild-wasm` of the same version, which is fetched from the registry once and kept in npm's cache. So `esbuild` installs, says its version, and its calls and its command work, `serve` and `watch` too.
- `rollup` gets what `@rollup/wasm-node` of the same version has, when it asks for `@rollup/rollup-linux-x64-gnu`. `lightningcss` gets `lightningcss-wasm` in the same way.
- A tool without such a version fails when it starts, and names itself and the reason.

## When a program is finished

Node ends when nothing is left that could still happen. The library says so itself: each handle and each request is one of our objects, and has `ref`, `unref` and an end. So the layer counts exactly those, as Node does, and also what the browser does for it, such as loading a module or compiling WebAssembly. It never waits a few turns to see whether something comes.

- Then `beforeExit` and `exit` run, what was printed before still arrives, however much it is, also after `process.exit`, where Node on Linux loses some of it, and the exit code is `process.exitCode`.
- An error that nobody catches prints what Node prints, with the program's own file names and lines, and ends with 1.

## Known to work

Somebody tried this in December 2026, before anything was built. Node 24.24.0's library starts in a Chromium worker with no line of it changed. `util.inspect`, streams, timers, and modules that import each other in a circle do the same as in real Node. The trial and its notes are in `node-in-a-tab/trial`. It isn't the layer, but it shows how the hardest parts can be done.
