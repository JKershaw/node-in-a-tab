Start: npm install && npm run build && node serve.js
Packs: node, storage

# Notes for whoever comes next

## Begun for version 6 (26 December 2026)

- **Several tabs at one address, 28 December.** See "Which tab?" under "Ports and pages". Tickets are gone: they were kept by address, which two tabs share.
- **`figures()` and `pid`, 28 December.** See "What it uses, and who is alive".
- **`node:wasi`** is `src/layer/wasi.js`. Compared with real Node 22 by a C program and two threads on shared memory. `proc_exit` without `returnOnExit`, in a thread, ends only the thread.
- **Tools in machine code** are in `src/machine.js`: esbuild is started as `esbuild-wasm` (`exec.js`), rollup and lightningcss are swapped at `process.dlopen`. A few files of npm are changed as it is unpacked (`NPM` in `machine.js`); a new npm has to still have those lines.
- **Which optional packages are left out:** those for linux and x64 that every package asking for them lists as optional. One that somebody needs outright is fetched, also if that somebody is optional itself. pnpm and yarn are as the registry gives them: they fetch everything, and keep their caches in the home folder.
- **The cache** goes to `/tmp/.npm` only where no layer of npm's settings has named one. npm hands `npm_config_cache=~/.npm` to everything it starts, named or not, so that value in the environment doesn't count as naming it.
- **Open: esbuild's `serve`.** `esbuild-wasm` refuses it. It would take a server of our own that speaks esbuild's protocol.
- **`esbuild-wasm` loses what goes into a file**, also on real Node. The starter makes `process.stdout` first, which prevents it.
- **`port.ref()`** without a listener keeps a program alive. emnapi (rolldown) counts on it.
- **A relay's `ask()`** goes from the module's worker over a port through the kernel to the page, so a sleeping program doesn't hold it up.
- **Trying here:** `npm test` stops at two checks of `lines.cjs` where `/tmp` can't be written, so run the other files one by one.
- **Trying here, 27 December:** the sandbox's proxy wants a password, which Chromium doesn't take from `HTTPS_PROXY`, and it signs HTTPS with an authority of its own. Without a way round both, the registry looks as if it refuses web pages. A local forwarder that adds the password, and `--ignore-certificate-errors-spki-list` for that authority's key, did it. For `test/refused.cjs` every `*_proxy` is taken away instead, `http_proxy` too.

Node in a tab, versions 1 to 5: programs, the kernel, the files and terminals; then ports and the pages that programs serve; then the web and npm; then everything that Harbour OS stands on; and now Claude Code, all of `crypto`, and a page that outlives its programs when they use up the memory. Version 6 is next. What Harbour OS itself needed, and the trial with Claude Code, are in its `runtime/`.

    npm install && npm run build     # dist/, from vendor/. With NODE_SOURCE=path it fills vendor/node anew from there. npm is fetched if it isn't in vendor/
    node serve.js                    # the page for trying, on PORT or 3000
    npm test                         # the files, saving and git alone, then every line of the pages that can be tried, in a real tab. Five minutes
    node test/version4.cjs 'fork'    # only the checks for version 4 with that in their name (version5.cjs: those for version 5)
    node test/save.mjs 5             # thousands of random changes, saved and brought back. The number is the seed
    node test/apart.mjs 5            # `apart` and `without`: each line by itself, then random changes with other folders named each time. The number is the seed
    node test/pages.cjs 'cookies'    # only the checks for versions 2 and 3 with that in their name (lines.cjs: those for version 1)
    node test/relay.cjs 'fails'      # only the checks for the relay with that in their name. It brings a stand-in for the relay and for GitHub
    node test/refused.cjs 'POST'     # `refused` and `onNoAnswer`, against made-up hosts that refuse in different ways. It needs `openssl`
    node test/figures.cjs 'pid'      # `figures()` and `pid`. It needs the whole Chromium. SLOW=1 lets the browser take its time over memory, as it does for everybody else
    npm run node-tests               # Node's own tests (NODE_SOURCE, ONLY, FAILED, AT_ONCE, TEST_SECONDS, CPUS): node-tests.txt and .json
    npm run measure                  # the numbers that the pages name: measured.txt, and those of a home folder of 200 MB
    node tools/stress.cjs 40         # many programs at once, some ended in the middle
    sh test/compare.sh path/to/node  # test/programs, in a tab and with a real Node 24.24
    node tools/try.cjs FILE          # one program of this computer in a tab. -c 'COMMAND' runs sh

The tests need `playwright`, which the project doesn't bring, and those for version 3 need the npm registry. If `HTTPS_PROXY` is set, the browser of the tests goes through it (`tools/tab.cjs`).

## How it is put together

| File | What it is |
| --- | --- |
| `src/index.js` | What a page calls (`calls.md`). It only passes on to the kernel |
| `src/kernel.js` | The kernel: programs, signals, what is typed and printed, watching for the page |
| `src/memory.js`, `src/files.js` | The shared block, and what Linux does in C: files, descriptors, pipes, terminals |
| `src/ports.js` | Part of the kernel: who listens where, who is connected to whom, and the question for `/` before a port is told of |
| `src/pages.js`, `src/cookies.js` | Part of the kernel: from the service worker to the program and back, headers, the script at the start, cookies |
| `src/save.js` | Part of the kernel: `save` and `restore` |
| `src/figures.js` | How much memory is in use: asking the browser, in the page or the kernel's frame, and the sum |
| `src/sockets.js`, `src/frame/socket.js` | A `WebSocket` in a page: the kernel's half, which speaks with the program, and the page's |
| `src/frame/` | What runs at the address of a port: `worker.js` the service worker, `page.js` the small page, `script.js` the script at the start of each page |
| `src/http.js` | HTTP/1.1 read from pieces of any size. The kernel reads answers with it, and the layer reads what goes to the web |
| `src/exec.js` | `PATH`, the marks, `#!` and `env` |
| `src/program.js` | The worker of a program, warmed up or not |
| `src/sh.js` | `sh`, `env`, `open`. Without Node's library, all of it waiting asleep |
| `src/layer/crypto.js`, `src/layer/openssl.js` | Everything in `crypto` but the usual hashes: what Node's C++ does with OpenSSL, and how OpenSSL is called |
| `src/layer/core.js` | The loop, errors, and the objects Node calls handles and requests |
| `src/layer/*.js` | The bindings: `fs`, `streams` (pipes, terminals, child processes, signals), `net` (connections, named pipes, names, the HTTP parser), `outside` (the web, and `tls`), `zlib`, `values` (buffers, text, URL, hashes), `code` (compiling, modules, stacks), `esm`, `serdes`, `brotli`, `zone` (`TZ`), `github`, `system` (all others, with messages and threads) |
| `src/layer/relay.js` | What goes through a relay: from a program's connection to the streams of the module that whoever uses this brings, and back |
| `src/layer/boot.js` | The order in which Node starts its library, the options, and which main script runs |
| `src/from-node.json` | The numbers and names that Node's C++ gives its library, asked of the real 24.24.0 by `tools/ask-node.cjs` |
| `src/start.json` | Which files of the library are in the first part (`tools/start-list.cjs` asks a running program) |
| `tools/rules.mjs` | The four changes that the build makes to the library |
| `vendor/openssl/` | OpenSSL 3.5.10, which Node 24.24.0 has, as WebAssembly. `functions.txt` names what can be called, `glue.c` is what can't be from outside, `build.sh` makes it again and needs zig |
| `vendor/python/` | `python3`: CPython 3.13.1 for WASI, and the small program that is its host. `build.mjs` makes the archive |
| `vendor/brotli/` | Brotli 1.2.1 as WebAssembly, with what it was built from. `build.sh` makes it again and needs clang |

## Where the kernel lives

In a frame at an address of its own, `0--NAME.localhost` or `0--NAME.example.net` (`makeHouse` in `src/index.js`, and the small page). A program that fills the memory of JavaScript, at about 3.5 GB, makes the browser end the whole process without asking anybody. When the kernel was a worker of the page, that took the desktop along. Now the page goes on, every program counts as ended with 137, each call fails and says why, and `start` works again (0.14 s).

- **Nobody tells the page.** The port to a dead process doesn't fire `close` (Chromium 159). So the page asks the frame every second, and after five without an answer it is over.
- The page speaks with the kernel over a port, and fetches our own files for it, so the server needs no new header.
- The frame is one pixel that can't be seen, and not `hidden`, because browsers give less to a process that shows nothing.
- Without a domain for the pages, or where the frame may not share memory, the kernel is a worker of the page as before.
- **The browser for tests keeps all origins in one process.** Every Chrome and Edge on a computer doesn't. `--site-per-process` in `tools/tab.cjs` makes it the same.
- One program can't be ended before it takes the others with it: a worker isn't told how much it uses, and one that is busy can't be asked.

## What it uses, and who is alive

`figures()`, since 28 December 2026. The kernel knew all of this already (`ps` asks it), and only the page was never told.

- **Who is alive** the page knows by itself: the kernel says when a program begins (`born`) and ends (`died`). So a kernel that is in the middle of something long can't delay the answer. The first save of 40,000 files holds it for 0.2 s in one go. `figures()` waits 20 ms for the size of the shared block, and then takes the last one. Longest seen: 22 ms.
- **Memory** is what `performance.measureUserAgentSpecificMemory()` says. Only a document may ask that, and only for its own process, so the small page of the kernel does it. Without that frame the page does, and only our own workers count.
- **The browser counts shared memory once for each worker.** A file of 300 MB with six workers was 1.8 GB. `withoutShared` takes the shared block and the library away from each, and `figures()` adds them once, as large as the block is now. What programs share among themselves (a `SharedArrayBuffer` with a thread) still counts for each.
- **It takes 10 to 20 seconds, and 60 where a worker sleeps or ends meanwhile.** Every shell that waits for a key sleeps, and can't answer. The browser leaves it out, and 5 MB are taken for each that is missing. A program that sleeps in `spawnSync` with much in its hands is therefore counted too low. The very first number of a tab also leaves out others, so a second measuring follows by itself. Until the first number there is `null`: up to a minute.
- **`most`** is the browser's limit for JavaScript (`performance.memory.jsHeapSizeLimit`, 4.1 GB) and the 2 GB that the shared block can grow to. Buffers lie outside of both. A program could reserve 16 GB of them, so `memory` can in theory be more than `most`.
- **The small Chromium for tests** (`chromium-headless-shell`) refuses the measuring. `memory` is `null` there. `--enable-blink-features=ForceEagerMeasureMemory` makes the whole one quick, but for sleeping workers.
- `src/frame/page.js` is bundled now, because it imports `figures.js`.

## The decision that everything else rests on: one shared block

`src/memory.js` and `src/files.js`. One `SharedArrayBuffer` of 8 MB that grows to 2 GB holds the files, the open files, the pipes, the terminals, and a mailbox for every program. The kernel, each program and `sh` run the same code over it.

- **Views.** Reading through a view that follows the growing memory costs 14 to 19 ns a word, and through one of fixed length 2 ns. So the views are fixed, and `lock()` makes new ones when the memory has grown.
- **The lock** is one word: 0, or twice the owner's process number, and 1 more when others sleep on it. It isn't the slot: a worker that was ended can still take the lock for a moment, sees that it is ended, and may only let go of what is its own. Reading takes it as well, so nobody sees half a change. Large reads and writes let go of it every 8 MB.
- **Every change is a transaction** (`tx`). `set()` writes the old value into a journal before it writes the new one. The change counts when the journal's length goes back to 0. If a worker ends in between, the next one sees that no running slot has that number, takes the lock, and undoes the journal. An exception inside, such as `ENOSPC`, undoes itself in the same way. Contents of files are written directly: whoever is ended in the middle of a long `write` has written a part of it, as on Linux.
- **Blocks that are given back** are released after the change counts, each in a step of its own. Nothing may write into a block that an undo would bring back. If a worker ends just there, that block is lost until the tab closes, and nothing else is.
- **Blocks** come from a buddy allocator, from 32 bytes to 64 MB. The first word says the order. The last 4 MB are kept for messages, pipes and closing, so everything goes on when files have used up the rest.
- **The tree.** An inode has 128 bytes. A folder is a hash table of `[hash, inode, name]`. A file is a list of `[address, end]`, the first four in the inode, in pieces of up to 4 MB, so appending never copies. An inode knows its folder and its name, which is what `realpath`, `cwd` and `fs.watch` need.
- **Descriptors** lie in shared memory too: each program has a table of open files, and an open file knows how many descriptors point to it. So a child gets the very same open file as its parent, and the kernel can close everything a program had when it ends.

### Who asks, and who wakes whom

- **The bell.** Each program has a slot with one word, the bell. Whoever has something for it adds 1 and calls `Atomics.notify`. A program that waits asleep uses `Atomics.wait` on it. One that goes on uses `Atomics.waitAsync`. The kernel is slot 0 and works in the same way. There and back takes 4 µs. Nothing else wakes anybody.
- **A question and its answer** are messages of JSON in a block, linked into the other side's mailbox. Whether the asker sleeps or goes on, the question is the same. An exit, a signal and a change in a watched folder are messages as well. `postMessage` is used only to start a worker, and between the page and the kernel.
- **Pipes** are rings of 64 KB. Whoever finds one empty or full puts a bit into its list of waiters, in the same step, so no waking is lost.

### When a worker is ended in the middle

The kernel takes the lock, marks the slot as ended, and lets go. After that the worker may run for two more seconds: the first thing it does with the lock is to look at its slot, and then it sleeps for ever. Then the kernel closes what it had. The process number is unique, so a slot can be used again at once.

**What went wrong with this, and is mended.** (1) An undo needs all three words of a free block, and the third wasn't in the journal: after a failed `mkdir` the list of free blocks was broken. (2) The lock held the slot, and a worker that had been ended let go of somebody else's lock. (3) A worker that was only warmed up counted as slot 0 and emptied the kernel's mailbox. `release()` now notices a block that is given back twice, `test/files.mjs` tries (1) and a worker that dies with the lock, and `tools/stress.cjs` the rest.

## Saving

`src/save.js`. The kernel does it, one piece after another, and answers others in between.

- **What changed is known at once.** Each inode has a word that says that it has changed, that it is new, or that something below it has. Whoever changes something writes it, up to the first folder that has the mark already (`soil` in `files.js`). So saving goes only where something is, and never through the whole tree. A file that has lost the name that its inode knows sets a flag, and then everything is gone through once.
- **Tried with programs writing all the while** (27 December): `test/save-busy.mjs`, and once more with a check that the save after the last write is exactly what is there.
- **Everything is looked at in one moment**, with the lock held (`atOnce`), and what each folder held then is kept as JSON. Making the pieces takes longer, and programs go on meanwhile. They only ever change what the next save is about.
- **What the save knows keeps its address** (`N_KNOWN`). An inode that programs have deleted stays as an empty shell until the save has seen that it is gone, and during a save (`SAVING`) even with its contents. Before that, on the 26th of December 2026, its block was given to something else and the save still took it for the old one. Then what was saved lacked a folder, or a file seemed to have hundreds of gigabytes and the kernel stood still reading it. It happened once in about thirty runs on a computer with two processors. `test/save-busy.mjs` finds it within a second.
- When a save fails, everything is made anew the next time, because nobody has got the pieces that were ready.
- **Pieces.** Folders and the contents of files have numbers of their own, and lie in bundles of about 1 MB. A bundle is one `Blob`. What changes leaves its large bundle and goes into a small one of up to 64 KB. The large one stays as it is, old contents included, until half of it is like that. So something that was changed can still be in a saved piece for a while. The contents of what was deleted can't: every bundle with any version of it is made anew. Only its name can stand in an old list of its folder.
- **A file of more than 1 MB has a bundle of its own.** So it is made anew only when it has changed itself, whatever is named or deleted next to it. Saves from before 27 December 2026 can have such a file together with others: it moves out the first time that this piece has to be made anew, and only then is it written once more.
- **Small bundles are never put together any more.** Up to 27 December more than 32 of them became large ones, also in a save in which nothing had changed, and pieces were made anew for nothing. What is new fills those that have room, so there are at most about as many as the changed files need.
- **Groups.** The home folder is one group, and each folder in `apart` another, with things, numbers and bundles of its own. A group is found by the inode of its folder, so one that is renamed and named anew keeps its pieces. `hidden` says which names in which folders aren't in the home folder's group. When that differs from the last save, `look` marks those folders as changed (`soil`), and all else goes the usual way: what is new in a group is made, and what is gone from it is dropped.
- **An inode can be known in two groups** (a file with a name on both sides). `holders` counts them, and only the last one lets go of it. The mark that it has changed is wiped off by whoever looks first, so `changed` in `look` remembers it for the others.
- **`pieces` has nothing of what is apart**, also nothing that it was earlier: `past` in a bundle says of what it has old versions, and with old lists of folders also what stood in them. After `restore` that is known too, but for files that an older version had already deleted. Such bundles (`unsure`) are made anew once when a folder is named.
- **`restore`** can tell what is missing only from `pieces`. A folder in `apart` isn't mentioned there at all, so whoever loses one isn't told.
- **To the page** goes only the key of a list that is the same as last time. With 200 pieces the whole list cost 0.04 ms in each save.
- **The form** is the same for a folder that is kept apart, as if it were a home folder. So nothing about it has changed since version 4, and the older version can read `pieces` as well. `NIAT`, the length of a JSON, the length of the contents, both. Laid end to end the pieces can be read too. Of what is there twice the last counts. This is what people have in their browsers now: a new version has to be able to read it.
- **`restore`** reads and compares everything first, and only then writes. If the home folder was empty, the pieces stay good and the next `save` gives the very same objects.

## Threads and messages

- A thread is a program with a slot of its own that uses the descriptors, the folder and the terminal of its main program (`S_MAIN`). Nobody else sees it: `kill` and `ps` don't find it. Starting one is asked with `postMessage`, because its port goes along, and because the one who asks may go to sleep right after.
- **A port has a letterbox in shared memory** (`sys.box`), so that a thread that sleeps, or never goes back to the browser, can take a message with `receiveMessageOnPort`. `module.register` and many packages count on that. What only the browser can hand on (shared memory, other ports, compiled WebAssembly, large transfers) goes through a port of the browser, and a letter says when its turn is. Such a message can't be taken asleep.
- **`fork`**: the messages go through the pipe, as in Node. A handle goes through the kernel before the message that belongs to it, with the name of its sender. Whoever reads looks into its mailbox once more, so the handle is always there before its message. Without both, connections were mixed up between children. Two programs that listen on one port take turns.

## Through a relay

`src/layer/relay.js`. When the handshake begins on a connection to port 443 of a host in `relay.hosts`, `outside.js` hands the connection over, and nothing reads it as HTTP any more. Without encryption, on another port or to another host it never gets there.

- **The module has a worker of its own**, which the program's worker starts with the first connection. In the program's own one `WebSocket`, `fetch` and the timers are Node's, and Node's `WebSocket` goes out through this very layer, which can't do that. So a module loaded there couldn't reach a relay. A thread has a module of its own as well.
- **The module's server has to allow other origins** (`Access-Control-Allow-Origin`), because programs live at the address `0--NAME.…`, not at the page's. Without it the connection fails with `ECONNREFUSED`, and the message says so. `serve.js` sends that header.
- `secureConnect` comes when `connect` has given its streams. So an error in there comes before it, as with a handshake that fails. The three seconds of silence don't count here.
- **256 KB may be on their way in each direction.** Each side tells the other what it has got rid of (`took`, `got`), and only then does more come.
- `end()` closes `writable`, and `readable` goes on. When the program has closed its connection, `writable` is closed after what was written before, and then `readable` is cancelled.
- A program that hangs up and has nothing else to do stays alive until all of it is out, but no longer than 3 seconds in which nothing moves. After `process.exit()` or a signal, what is still on its way is lost.
- What came before an error is read first. A program that isn't reading hears of the error when it writes.
- `connect` is told the host and not the `servername`. So the certificate that a program sees names the host, and another `servername` fails with `ERR_TLS_CERT_ALTNAME_INVALID`.
- What the module does wrong beside its connections goes to the console of the browser, and doesn't end the program.
- **A host that `refused` lets onto the list** is noted in shared memory (`sys.keep`), so all programs see it at once. The kernel asks the page, once for each host at a time.
- **A connection that was the browser's changes over** (`change` in `outside.js`): the bytes of the request, kept as the program wrote them, are the first that the relay gets. A connection that is kept alive does this with its next request.
- **Never twice.** A page can't tell whether the browser's own question (the preflight) was refused, or only the answer after it. So before a request that changes something and that the browser asks about, to a host that hasn't answered this program yet, a `HEAD` with the same headers goes first. If that is refused, the page is asked, and on `true` the request goes through the relay and no other way. After a request that the browser has sent, only `GET` and `HEAD` are sent again. All this only where `refused` is given.
- The registry is never asked about: it allows web pages, and what it refuses is a header or a call of npm's own.
- Tried with a stand-in that passes bytes through a WebSocket: to a real `git http-backend` (clone, commit, push), and to the real npm registry (`npm install express`, 3.8 s). The real github.com couldn't be reached from there, and no module with rustls was there to be tried.

## `git` and GitHub

github.com refuses web pages. If it is on the list of a relay, `git` speaks with it as anywhere, and none of the following is used. Without one, `src/layer/github.js` answers what `git` asks it for out of `api.github.com` and `raw.githubusercontent.com`, and only then. It puts commits, tags, folders and files together again and compares each SHA-1. GitHub leaves out the time zone of a commit, so it tries them all.

- Without a token GitHub answers 60 times an hour. **A clone takes three**: the project, its newest commits, and the tree of the newest. The files don't count. It gets the main branch, or the one that `-b` names, and says how to get others. `git fetch origin NAME` takes 3, `git fetch` 2 and 2 for each branch, `git pull` 1 if nothing is new. `--depth` gives up to 50 commits.
- **What is wanted stands only in the line that was typed** (`wishOf`): git asks a server for all its branches in the same way each time. Whoever isn't `git` gets up to 5 as before.
- `git fetch` offers only as many branches as the questions that are left can bring, and says how many it left out. So the limit cuts nothing in the middle, and what is there stays good. `--prune` needs all, and refuses if there isn't enough left, because it would take away what it wasn't told of.
- It can't push. A commit with an unusual header can't be put together, and then the clone fails and says which. A project with more than 100,000 files doesn't work either.
- Tried with the real API on `JKershaw/canon-research`: 3,071 files in 30 s, of which 22 were this sandbox's proxy (130 files a second, however many at once). All else with `test/github-stand-in.cjs`, also private projects.

## The shell

`sh` is still small. Its prompt looks like the one in WebContainers but isn't written the same: Harbour OS knew that one, and then held back what was typed after an Enter until a prompt came or 250 ms were quiet (`programs/typing.js` there). Claude Code is never quiet while it works, so even Escape got stuck. A prompt that it doesn't know makes it pass everything on. What is typed ahead waits in the terminal, as on Linux. There are also `&`, `wait`, `jobs`, `kill`, `$!`, an open quote or `|` that goes on in the next line, and pasting. In a terminal, a command that isn't there as a file is given to the `bash` that `SHELL` names. `/bin/sh` and `/bin/bash` lead to that one as well, but the command `shell` never does.

## crypto

Node's own OpenSSL, and not something that does the same. So names, errors and formats are right without anybody having to look them up: a script with 60 things in it gave the same text here and in the real Node at the third try.

- It has 2.1 MB and comes when a program first needs it (44 ms). md5, sha1, sha2 and ripemd160 with `createHash`, `createHmac` and `hash`, and random numbers, stay in JavaScript, because nearly everything needs them.
- `openssl.js` calls the C functions as they are. What has to lie in OpenSSL's memory for a call is put there by `during` and taken away at its end. What lives longer is freed when its object is gone (`own`). Every call of the library begins and ends with an empty list of errors (`clean`).
- `crypto.js` follows `src/crypto/*.cc` file by file, with ncrypto from memory, because its source isn't in `/work/node`.
- There are no threads for it. `generateKeyPair` with a callback comes later, but in one go. An RSA key of 2048 bits took 107 ms (54 in the real one), 20 signatures 91 ms (21), scrypt 53 ms (66).
- TurboSHAKE and KangarooTwelve aren't in OpenSSL, and come from `@noble/hashes`.
- `setFips(true)` does what it does in a Node without a FIPS provider: nothing works any more.

## Ports and pages

- **A connection** is a pipe that goes both ways (`sys.pipe(true, true)`). Whoever connects makes it and asks the kernel, which puts the other end into the program that listens and tells it with a message. After that the kernel has nothing to do with it. A path as an address (`listen('/tmp/x.sock')`) works in the same way.
- **What the kernel says over HTTP itself** (the question before `onPort`, and requests of pages) goes over the same kind of connection, with one end at the kernel. So a program can't tell them from another program.
- **The way of a request**: page → service worker of its address → `MessagePort` → `src/pages.js` in the kernel → connection → program. The page that runs everything isn't in between. 1 MB may be on its way in each direction, and then the faster side waits.
- **The hidden frame.** For each open port `src/index.js` puts a frame into the page, at that port's address (`/node-in-a-tab.html?KEY`). It registers the service worker, and it is the one whom a new service worker asks for its connection, after the browser has ended the old one. It costs a process, so it goes 30 seconds after the port has closed.
- **Which tab?** The browser gives two tabs that use the same name the same service worker. A page says whose it is (`KEY` stands in our script). A navigation can't, so with more than one tab the small page comes first, finds out from the page around it, tells the service worker, and loads again. A form with `POST` goes the same way, and the browser sends it once more with its body.
- **By the browser's number, never by address.** When a page loads again or goes on, the browser gives the number of the page that asked (`clientId`; the same in Chromium 139, 149 and 161). `known` in `worker.js` says to which tab each number belongs. The hidden frame keeps a copy (`yours`, `pages`), because the next service worker begins with nothing. Who isn't in it is asked for (`whose`): a page answers for itself, for the `srcdoc` frames in it, and for workers made from a `blob:` whose address it has made.
- **The hidden frame has to be there before `onPort` tells of the port.** Else the service worker sees only the other tab, and gives its page. So `start` waits until it has connected, a second after it has loaded, or 10 seconds, whichever is first.
- **What is still a guess.** A frame that is shown at an address before `onPort` has told of it, or long after the port has closed, while just one other tab runs something there, gets the page of that one. And if nobody answers for a worker or a frame within a second (a worker from a `blob:` that a worker has made), it's the tab whose frame is the last in the browser's list.
- **A `srcdoc` frame made after the browser has ended the service worker** gets no answer to its requests in Chromium 149. A service worker with none of this does the same there.
- **Long answers.** The browser ends a service worker after 30 seconds without an event. While an answer goes on, the kernel has the hidden frame send it a message every 15 seconds. `node test/hours.cjs` tries it for 7 minutes.
- **`document.cookie`** has to answer at once. A synchronous request would have been simplest, but Chromium doesn't pass those to a service worker. So the page has its own list (`src/cookies.js` runs on both sides). Before an answer with `Set-Cookie` is handed on, every page of the port has got the new list. What a page sets goes with a `fetch`, and later requests of that page wait for it.
- **Hosted**: put `dist/pages/node-in-a-tab.sw.js` at that path below `*.example.net`, and give `dist/pages/node-in-a-tab.html` for every other path, both with the three headers that `pages.md` names. `serve.js` does just that for `*.localhost`. It was tried only on `localhost`.

## The web

`src/layer/outside.js`. A connection to an address that isn't this computer is a pipe too, and its other end is in the same program: there the bytes are read as HTTP, the browser's `fetch` is called, and the answer is written back. So sockets, agents, `undici` and `tls` are untouched. `TLSWrap` hands everything through and says that the certificate is good, because the browser has examined it.

- `dns.lookup` gives addresses from 198.18.0.0/15, which belong to nobody, worked out from the name. Each program remembers its own.
- The first answer that a host refuses makes the layer ask once more without the headers that need permission, only for `GET` and `HEAD`, and remember it. The npm registry is known from the start.

## The HTTP parser

`llhttp` out of `undici.js`, found by the build (`dist/http-parser.wasm`). It has no callback for the extensions of chunks, so their limit isn't kept, and it doesn't know `kLenientHeaderValueRelaxed`. Node runs `nextTick` and promises after each piece of a body. Here only the browser can do that, so the parser pauses there and goes on in the next turn.

## npm

It is in `dist/npm.tgz`, just as the registry gives it, and is unpacked to `/usr/lib/node_modules/npm` when `npm` or `npx` is run for the first time (0.2 s). Before that a program doesn't find it there. pnpm 10 and yarn 1 are there in the same way, because Harbour OS says that they work from the first start.

## What `await` costs, and how it is kept

Every file with an `await` or `import()` is parsed and rewritten. For `tsc` that took 0.7 s each time. The result is now kept in shared memory, in a folder without a path (`sys.recall`, `sys.keep`), under a hash of the text, until the tab closes. It never takes the last 512 MB.

## Imports

An import is a variable with its own name in the module's function, filled before the module runs, so V8's messages name it as Node does. If an export changes later, the assignment tells those who have it (`$live.x(x = 1)`). In a circle of modules, and where an export is changed by a pattern, it is asked for each time as `$im.x`. There a message can still show `$im.x`.

## The order

- One task of the browser for each callback that Node makes. After it, one more task finds the promises done, and a second one has heard of each rejection that nobody handled: the browser posts that report after the first (measured, 3 µs a task). So nothing runs before a rejection is known, which the trial couldn't do.
- `runMicrotasks()` in the middle of Node's loops leaves them by an exception (`DRAIN`), as in the trial. It isn't caught but stopped in `finally`, so that a real exception goes on to the browser's `error` event, and only there one learns where it was thrown.
- The loop ends as libuv does: before each round it looks whether a handle, a request, a timer or an immediate with a `ref` is left.

## Rules for the library

Four, each with its reason in `tools/rules.mjs`: every `await` puts back the context of `AsyncLocalStorage`; `processImmediate` remembers the immediate before; large arrays are pushed in smaller pieces, because a worker's stack is smaller; and the repl does without the inspector. No line moves.

## Packs

[Node](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/node.md), and for the page for trying [Quiet tool](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/quiet-tool.md) with its fonts, [Phone](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/phone.md), [Static page](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/static-page.md) and [Plain words](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/plain-words.md). [Building agent](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/building-agent.md) for the way of working. [Reading from GitHub](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/reading-from-github.md) for `git`, and [Storage](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/storage.md) for saving. [Through a relay](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/through-a-relay.md) is for whoever writes the module of a relay. None of it is in here.

From npm, all MIT: `esbuild-wasm` and `acorn` to build with (not `esbuild`: that is machine code, and its install script ended the start inside Harbour OS with `ENOEXEC`), `@noble/hashes` (hashes), `pako` (zlib), `cjs-module-lexer` (names that a CommonJS file exports), `@xterm/xterm` with `addon-fit` (only the page for trying). Not from npm: Brotli (MIT), OpenSSL (Apache 2.0, and a part of Node), CPython (Python's own licence, as free as MIT).

## What the pages left open, and what was decided

- **A worker in reserve.** The kernel always keeps one worker with the library started. That is why an empty program takes about 20 ms and not 70 to 90. It costs about 16 MB once, as much as a program that waits.
- **Parts of the library.** Part 0 has what nearly every program loads. The others (rest, types, web) are fetched at the first need and then shared by all programs, as text in shared memory. Each file is compiled when it is first required.
- **`sh`** has also `true`, `false`, `:`, `ls -l`, `echo -e` and `${X:-y}`. `( )`, `$( )` and `if` aren't there, and it says so.
- **`/bin/ls`, `cat`, `echo` and the others** that `sh` has built in are files as well, because programs start them by name.
- **`onPort`** asks a port for `/` only once somebody wants to know, because the question is a visit that a program can count. Whoever calls `onPort` later hears of the ports that are open already. Something that answers without speaking HTTP, or hangs up, is told of at once. Before a port is told of, its hidden frame may take up to a second.
- **`onPageError`** also tells of scripts, pictures and styles that can't be loaded, as `error`. `where` is the path without the first `/`, and `index.html` for the page at `/`.
- **`addToPages`** gives a promise. A script can't be taken away again.
- **`run` with a file as its folder** fails with `ENOTDIR`.
- **Ports below 1024** may be opened by everybody. `::` and `::1` are there next to `127.0.0.1`.
- **A name that can't be part of a domain** (`Ann.B`) becomes `ann-b-` and a hash of it.
- **A redirect** to `http://localhost:PORT/…` is turned into the address of that port, because the browser would leave the frame's origin otherwise. `Referer` and `Origin` are turned the other way round.
- **`Accept-Encoding`** isn't sent to programs, because the browser unpacks nothing that comes from a service worker. If one packs its answer all the same, the service worker unpacks it (gzip, deflate, and Brotli where the browser can). Such a page doesn't get our script.
- **A page's own service worker** can't be registered: there is room for one, and it is ours. `register` fails with `NotSupportedError`.
- **A connection to the outside on which nothing is said** for 3 seconds fails, and names host and port. Else a database client would wait for ever.
- **`relay`**: large and small letters in `hosts` don't matter. With hosts and no `module`, `start` works, and a connection to one of them fails and says so. More under "Through a relay".
- **`process.report.getReport()`** gives the part that programs look at: versions, Linux, the C library. npm needs it. `writeReport` fails by name.
- **`apart` and `without`** (27 December 2026). A path that lies in another one that was named counts as not named, whichever of the two lists each is in. So `without: ['node_modules/.cache']` does nothing next to `apart: ['node_modules']`. What stands in both lists is left out. A file or a link in `apart` counts as not there. A link on the way is followed, the answer then has the path without it, and one that leads out of the home folder gives `EINVAL`. So do the home folder itself, an empty path, and text in place of a list. The answer has `project/node_modules` also for `./project/node_modules/`.
- **`restore`** without `pieces`, or with a list as before 27 December, fails with `ERR_INVALID_ARG_TYPE`. If one of `apart` is damaged, nothing comes back at all. If the folder in which it lies isn't in `pieces`, because the two are from different saves, that folder is made. What `without` names and what isn't there yet comes back if it was saved.
- **After `ask()`** `ended` waits for everything that the program had started, and each gets `SIGTERM` once: npm and bash pass it on, and a second one would end programs that listen with `once`. For 5 seconds a `SIGKILL` from inside waits, too, because Harbour's bash insists after 2.5. `runtime.md` of Harbour OS wants the first two, calls.md is silent.
- **`empty` and `serves`** of what `run` gives aren't in calls.md: a promise that is done when nothing is left of all that it started, and whether something left behind was listening when it ended.
- **`python3`** is there as npm is, and comes when it is first run. The pages don't name it. WebContainers brought one, and coding agents use it. WASI knows no other programs, threads or network, so `subprocess` says that it can't, and there is no pip.
- **`O_NONBLOCK`** counts for `/dev/tty`: reading gives `EAGAIN`. Claude Code empties the terminal in that way before it ends, and hung without it. The same is why it never ended in WebContainers.
- **A key goes to another thread** as its bytes, and becomes one there again.
- **`TZ`** works. A program that is given another zone gets a `Date` whose local half is worked out with `Intl`.
- **`let`, `const` and `class`** at the top of a script stay for the next one, in `vm` and in the repl.
- **`/dev/zero`, `/dev/urandom`, `/dev/random`, `/etc/group`, `ps`, and links in `/usr/local/bin`** are there, because the commands count on them.
- **`onOutput` for a second listener**: it gets what came before, too, up to the last 4 million characters. Nothing is dropped before the first one has listened.
- **Output that nobody takes**: 1 MB may be on its way to the page. Then the program waits, as with a slow terminal. A pipe behaves as in Node on Linux: the program goes on, and the rest is written before it ends.
- **At most 100 programs and threads at once.** One more fails with `EAGAIN`. With 255, a program that started itself again and again took the tab down. Now it takes 2.2 GB, everything else goes on, and `force()` ends it.
- **Reading takes the lock too**, and `atime` doesn't change when somebody reads (as `noatime`).
- **`v8.serialize`** isn't on the pages' list of what comes later, so it is there. `node --test` needs it.
- **Copies instead of commits**: this computer signs commits with a program that isn't there. The copies are in `/work/copies`.

## Where the pages didn't fit

- `pages.md` wants `document.cookie` to work and leaves out how: see above.
- `network.md` says that the registry gives a web page no answer for a package that isn't there. Here, through a proxy, it did give a 404 that could be read. Both work.
- `node-in-a-tab.md` says that what comes later fails with `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`. The histograms of `perf_hooks` do so when one is made.
- `calls.md` speaks of "normal output and errors together in the order in which they came". That is so, because without a terminal both are one pipe. So a program can't tell them apart there either, and `process.stdout` is a pipe.
- `network.md` says that a host that refuses web pages gives `ECONNREFUSED`, and the version table that `git` works. Both can't be true of github.com. We chose `git`, and for everything else github.com still gives `ECONNREFUSED`. The page should name the exception.
- `kernel.md` could name `pnpm` and `yarn` beside `npm`.
- `node-in-a-tab.md` says that `console.log` of any promise says `<pending>`. Promises that the library itself makes for web streams are known, and are shown as they are.

## What doesn't work yet, or can't

Nothing here is hidden behind a success: it either fails by name, or is on this list.

- **`async_hooks` doesn't see promises.** A browser has no hook for them. `AsyncLocalStorage` works, over `await`, `for await` and `then`, in programs and in the library. `executionAsyncId()` after an `await`, and `domain` with promises, don't. Node's private marks are ordinary symbols here, so `markAsUntransferable` on a prototype counts for its objects as well.
- **A promise looks pending** in `console.log`, as the page says. An iterator of a `Map` shows as empty there, because looking into it would use it up. An object whose prototype was taken away shows as `[Object: null prototype]`, without the name of its class.
- **`vm`**: a second world, `timeout`, `codeGeneration: { strings: false }` and `measureMemory`. A `timeout` is accepted and nothing stops the code. Private marks of Node show up in `Object.getOwnPropertySymbols` of a context.
- **The repl** shows no preview of what is being typed, because that needs an inspector. Ctrl+C doesn't stop an endless loop in it: close the terminal.
- **Threads**: `SHARE_ENV` fails by name, limits of memory are accepted and not kept, and heap snapshots, profiles and `cpuUsage` fail by name. A `BlockList` can't go to another thread.
- **A folder with tens of thousands of files in it** is written anew as one list when one of them changes. That takes about 15 ms for 20,000.
- **`process.memoryUsage()` and `v8.getHeapStatistics()`** are estimates: a worker isn't told. `os.cpus()`, `os.totalmem()` and `os.loadavg()` as well.
- **A stack** names a few functions differently (`Module._extensions..js` for `Object..js`), because the browser's V8 is 15.9 and Node's 13.6. It was left so. In library files with an `await` the column can be off, and never the line.
- **The place of an error that is made in one line and thrown in another**: Chromium says where it was made, Node where it was thrown. For `const err = new Error()` with `throw err` below it, the layer looks it up. Otherwise the line above the message can differ.
- **A program that changes `Array.prototype[Symbol.iterator]` or `RegExp.prototype` itself** can break the layer, where real Node's C++ goes on.
- By name: `process.execve`, `process.report`, `perf_hooks.createHistogram` and `monitorEventLoopDelay`, `dns.resolve` and the like, `dgram`, a server for `https` or `tls`, certificates of one's own, Zstandard, `navigator.locks`, `node:inspector`, `node:sqlite`, `node:wasi`, and in `crypto` keys out of an OpenSSL STORE and a memory of its own for secrets.
- `eval("import('x')")` goes to the browser's loader and fails. `new Function` with `import()` works.
- A block of shared memory is lost if a program ends just between a change and giving its blocks back. It is at most one file's worth, until the tab closes.

## Lines that aren't true as they stand

The builder kept the whole list, which wasn't kept here. The ones that matter:

- "When memory is used up, everything goes on" holds for files and buffers. When a program fills JavaScript's own memory, all programs end and only the page goes on.
- Claude Code was tried with a stand-in and a made-up key, and never with the real service.
- "All works that works over TLS" through a relay: not HTTP/2, and not a certificate of the program's own, which fails by name.
- "A save takes no longer than in an empty home folder" with 200 MB apart: in turns in one page, 2,000 times each, 0.245 to 0.275 ms and 0.240 to 0.265 ms. That is 0.005 to 0.01 ms more, less than from one run to the next. With the same 200 MB in `/tmp` there was no difference. Not apart, those 200 MB cost about 0.1 ms.
- Express in 10 seconds: 8 to 10.6 seconds the first time in a browser here, and 3 to 6 after that. The registry needed 0.15 s for each answer, and npm asks for only three packages at a time with four processors.
- The very first read in a new program takes 0.08 ms and more, because nothing is compiled yet.
- Edge and a real domain with a star weren't here to be tried. An answer that goes on was tried for 7 minutes and not for hours.

## Packages that were tried

Installed in the tab by the npm that runs there, on the 24th of December 2026.

| Works | |
| --- | --- |
| Servers | Express 5.3, Fastify, `ws`, `axios` |
| Languages | TypeScript 5.9 (`tsc`), Babel with its presets, Sass, `ts-node` with a `tsconfig.json` and TypeScript 5 |
| Bundlers | webpack, also with its minifier, `@rollup/wasm-node`, `esbuild-wasm` |
| Tests | mocha with chai, tape, ava |
| Harbour's Store | TiddlyWiki, Node-RED, Marp, JSON Server, HTTP Server, Harbour, Canon. Claude Code 2.1.112: see below |
| Tools | Prettier, ESLint, `@inquirer/prompts` with chalk and ora in a terminal, commander, yargs, cowsay with `npm install -g` |
| Libraries | React's server side, date-fns (5,336 files), lodash, dayjs, glob, marked, js-yaml, uuid, nanoid, semver, pino, winston, rxjs, handlebars, ejs, bcryptjs. cheerio, jsonwebtoken, nodemailer, body-parser and got were only loaded |

| Doesn't work | Why |
| --- | --- |
| piscina, with its usual settings | makes a histogram of `perf_hooks` |
| esbuild, tsx, rollup, Vite 8 (through rolldown), TypeScript 7 | programs in machine code. `npm install esbuild` fails at its own script. The others can be installed and fail when they start |
| jest | says that it can't find its runner. Its resolver (`unrs-resolver`) is machine code |
| `npm audit` | the registry refuses web pages there. It says so and ends with 1. `npm install` goes on without |
| packages from git | Harbour's `git` can't do all that npm asks of it, and says so. By themselves there is no `git` |
| `npm login`, `publish`, private packages | not tried. The registry doesn't take npm's own headers from a web page |

## Claude Code

`runtime/test/claude/` in Harbour OS has a stand-in for `api.anthropic.com`, a small project, and a whole piece of work with it in 28 steps, the same in a window of Harbour OS and in a terminal of this computer with the real Node (`conversation.cjs`), and the comparison of what both showed (`compare.cjs`). The real one runs in a world of its own without a network and without anything that this computer is signed in with (`real.sh`): **without that it finds the token of this computer by its path**, also with an empty environment.

- The screens are the same in every step but for times, numbers and tips. It reads, asks, runs `npm test` and a server, whose page opens in a window, changes three files, is stopped with Escape in an answer and in a command, takes a paste of 1,000 lines, starts a second agent, ends, and is found again with `--continue` in a new tab.
- **What is different**: it takes longer to start, because 13.6 MB are parsed for their `await`s once in each tab. `curl` isn't there. Its bash is Harbour's, its `rg` Harbour's too. MCP servers, `/login` and the sandbox for commands weren't tried.
- The real service lets a web page in only with the header `anthropic-dangerous-direct-browser-access`. Claude Code sends it by itself. The stand-in insists on it. **Nobody has tried the real service or a real key.**

## For version 6

- 3.6 s of the first start of Claude Code go into rewriting its `await`s with acorn (2.5 s of parsing). The result is kept until the tab closes. Kept in the browser's own storage it would be there after a reload.
- An inspector that only does `Runtime.evaluate` without side effects would bring the previews of the repl.
- `perf_hooks.createHistogram` is what the most packages miss now.
- Vite needs Rollup or Rolldown, which are machine code. `@rollup/wasm-node` works, and `@rolldown/binding-wasm32-wasi` is on npm: it wants threads and `node:wasi`, for which `vendor/python/python3.js` has most of the calls.

## Node's own tests

**2694 of 2878 tests pass.** 184 fail, and 1879 of 4757 don't count for version 5. 574 seconds, in Chromium 159, pinned to two processors that others used, too. Version 4 had 2468 of 2634, and nothing that passed then fails now. Of the 251 that concern `crypto` and count, 231 pass. After that run typing ahead and `ps` were mended, and the tests around them were run again.

The causes, with the largest first:

- What V8 shows only from inside: heap snapshots, profiles, limits of memory and the times of the loop, in `worker`, `perf` and `performance`.
- `vm` with a world of its own, and modules in it (26).
- Promises in `async_hooks`, `promise_hooks` and `domain` (about 24).
- The previews and Ctrl+C of the repl, which need an inspector (most of its 16).
- `crypto` (20): four look for a large prime, pass alone and take more than 30 seconds next to four others; three want what a FIPS provider changes; three a snapshot or a `vm` with a world of its own; the rest are single ones, such as an OpenSSL STORE, a memory of its own for secrets, and the slowest keys of SLH-DSA.
- Connections that are given to a thread, and descriptors for sockets that aren't connected yet (8).
- `process.execve`, what a program changes in the prototypes of `Array` and `RegExp`, `SHARE_ENV`, and single ones.

`tools/uncounted.cjs` has the rules by which a test doesn't count. Servers for `https`, `http2` and `dgram` are the largest group: they need connections that a web page doesn't get. Five or six tests come and go when the computer is busy (`worker-memory`, `worker-message-port-message-before-close`, `process-exit-code-validation`, `child-process-spawn-windows-batch-file`, `child-process-spawn-timeout-clear-on-error`): alone they pass. `ONLY` with `NIAT_OUT=/tmp/x` runs parts next to each other.

## Measured

`npm run measure`, 2026-12-24T08:34:17.976Z, Chromium 159.0.8154.112, 4 processors, load 7.0 12.2 13.5. The computer was shared with others.

- Reading a file of 2 KB: 0.0054 ms, as a Buffer 0.0065 ms, the very first 0.07 ms (wanted: 0.05 ms)
- stat: 0.0023 ms (wanted: less than 0.01 ms)
- Creating a file: 0.0069 ms (wanted: less than 0.1 ms)
- An empty program, from run() to its end: 16 ms (from 13 ms to 37 ms) (wanted: 100 ms)
- Three at once, until the last has ended: 113 ms (wanted: -)
- An empty program with spawnSync, one after the other: 59 ms (wanted: 100 ms)
- A small page in a frame, from the second time on: 16 ms (from 14 ms to 21 ms), the first time 24 ms (wanted: 50 ms)
- npm install express with nothing kept, three times: 10121 ms, 3197 ms, 3769 ms (wanted: 10 seconds)
- A program that waits: 18.1 MB of its own (wanted: 20 MB)
- The whole tab with one program in reserve, with 10 and with 30 that wait: 60, 235 and 598 MB (wanted: -)
- A home folder of 200 MB in 20000 files, in 203 pieces: comes back in 833 ms, 860 ms, 852 ms (wanted: 3 seconds). What came back: 21400 change 14. Pieces kept as they were: true
- Saving after a change to one small file: 0.6 ms there, and 0.4 ms in an empty one (wanted: no longer). The first save of all: 510 ms

The saving again on 27 December 2026, on a Mac with 10 processors, in Chromium 149 (headless, from `playwright` 1.61.1): 200 MB in 202 pieces come back in 391 to 451 ms. A save after a small change takes 0.3 ms there, 0.3 with the 200 MB apart, and 0.2 in an empty one. The save that moves them apart takes 225 ms. In `test/version5.cjs` the two comparisons of `crypto` need a real Node 24.24.0 and fail with 25.9, before these changes as well.

Under the same load an empty program took as long as in version 4. The first `npm install express` in a browser took 8.0 to 10.6 seconds here, and 7.8 to 9.3 with version 4 a minute before: the registry answers slowly through this sandbox's proxy, and with a load of 7 it goes over the 10 seconds. With a load above 10, `spawnSync` took 106 ms and a small page 46 ms. Three checks wait for a fixed time and can fail next to other tests: the program that starts itself without end, the child that prints without end, and `onPort: opens and closes`. Alone all three were true.

Seen once and never again: after Ctrl+O in Claude Code some letters of the screen before stayed there. That was before the terminal was mended. 44 times in a row and in five whole conversations since it was right.
