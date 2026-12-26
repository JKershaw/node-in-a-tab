# Notes on the trial

Node 24.24.0's own library starts in a Chromium worker (159), over an `internalBinding` written by hand, and no line of `lib` is changed. `console.log`, `util.inspect`, `require`, `import`, streams, timers and an in-memory `fs` work. This is a trial and not the layer: there is no kernel, no shared file system, no processes, no network and no crypto.

    node build.cjs                      # packs /work/node into dist/
    node trial.cjs programs/order.js    # runs it in Chromium
    COMPARE=1 node trial.cjs programs/* # and says whether the Node of this machine (22.24) does the same

On 23 December 2026 everything in `programs` did the same as Node, except `known-difference.js`.

| File | What it is |
| --- | --- |
| `build.cjs` | `lib` and `deps` into `core.js` (what every program loads, listed in `start.json`) and `rest.js` (fetched with the first thing that isn't in there). Options and symbols are read from `src` |
| `boot.js` | The order of the start, from `src/node_realm.cc` |
| `layer.js` | The bindings, and the loop |
| `esm.js` | `ModuleWrap`: modules with `import`, compiled to functions |
| `worker.js`, `trial.cjs` | One program in one worker, and the page around it |
| `checks/` | What Chromium does with shared memory, sleeping workers, frames and service workers |

## What was hard to find

- **The order of `nextTick`, promises and timers.** Node's library calls `runMicrotasks()` in the middle of its loops, and a browser has no such call. But `processTicksAndRejections`, `processTimers` and `processImmediate` can all be left by an exception at just that place, and go on there at the next call. So `runMicrotasks()` throws a marker, the loop returns to the browser, the promises run, and the next task goes on. `programs/order.js` is the proof. Look for `DRAIN`.
- **`AsyncLocalStorage` across `await`.** A browser doesn't carry it. `esm.js` turns `await x` into `$frame.back($frame.now(), await x)`, puts the context back in `catch` and `finally`, and `then` is wrapped for the program. `for await` and async generators are not done.
- **Modules.** Each becomes a generator: the first `next()` creates its functions and hands out getters for its exports, the second runs it. So circles, live bindings and `require` of a module go through Node's own loader. Not done: `vm.Module`. Not tried: the order of several modules with top-level `await` in one circle.
- **`require`.** `new Function` moves every line by two, so the code is put behind a head on the same line, with `eval`. `import()` in such code would go to the browser's own loader, so it is rewritten.
- **Unhandled rejections** are reported by a browser in a later task. Before a program ends, we reject a promise of our own and wait for its report: then all earlier ones have come. A timer that is due at once can still run before the report, which Node doesn't allow.
- **`process.exit()`** must not return. The worker says it is over and then sleeps for ever, until it is ended from outside.
- **Globals.** What Node doesn't have (`self`, `importScripts`, `postMessage`) is deleted after the start, because packages look for it. Keep what you need before.

## Take care

- The numbers in `dist/data.js` (`constants`, `uv`, `providers`, `config`) are asked of the Node that builds, version 22. Take them from `src` and `deps/uv/include` for the real thing. The two versions do differ: in 24 `hexSlice` and its kin get the buffer as first argument, in 22 as `this`.
- The arrays in `async_wrap`, `timers` and `task_queue` follow `src/env.h`.
- `cjs_lexer` is C++ in 24.24 and has no JavaScript in `deps`. Here it is a few regular expressions. Use the package `cjs-module-lexer`.
- `config` says that there is no OpenSSL, no ICU and no inspector. So `crypto`, `https`, `tls` and `http2` don't load yet, and neither do `http`, `repl`, `inspector`, `trace_events`, `node:test` and `node:sqlite`. `http` wants a real array of `methods`; `repl` calls `vm.createContext` while it loads, and `tls` calls `crypto.startLoadingCertificatesOffThread`.
- `string_decoder`, `vm.compileFunction` and most of `fs` are missing. `layer.missing` lists what was looked at and isn't there.
- A property that a binding doesn't have gives a function that fails if the name begins with a letter, and is noted.
- The HTTP parser in `deps/undici/undici.js` (`lib/llhttp/llhttp-wasm.js`) reads requests too: `llhttp_alloc(1)`. Tried with a chunked body, trailers, two requests in a row, `Upgrade` and a wrong method.

## Measured in Chromium, while others used the machine heavily (load 12 to 16 on 4 cores)

| What | How much |
| --- | --- |
| An empty program, from `new Worker` to its exit | 100 to 200 ms, of which the library itself 25 to 55 |
| Memory for one program, by the size of the process | 21 MB with the whole library, 9 MB with only what starts (then 1.6 MB of source, now 1.8) |
| `readFileSync` and `statSync` of a small file, from a `Map` | 0.0012 ms and 0.0009 ms. So nearly all of the 0.05 ms is free for the shared memory |
| Parsing and rewriting a module of 15.5 MB | 3.2 s, in Node. Claude Code needs the result kept |
| A `SharedArrayBuffer` that can grow to 2 GB | Works, and other workers see it at once. If two grow it together, one gets an exception and has to look again |
| Reading single numbers from it | 14 ns, against 2 from one of a fixed size. Copying 4 KB takes the same |
| A worker that the kernel starts while the asker sleeps | There in 6 to 11 ms, also with the page busy. If the sleeper starts it itself, it never comes |
| `terminate()` on an endless loop | The loop runs on for 2 seconds, and goes on writing into shared memory |
| `TextDecoder.decode`, `encodeInto`, `getRandomValues`, `Blob`, `subtle.digest` | Refuse shared memory: copy first |
| An answer through a service worker | Still coming after 10 minutes. After 44 s of idleness a new service worker asked for its connection, and the request was answered in 63 ms |
