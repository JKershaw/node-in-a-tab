# Node in a tab

Runs Node programs inside a tab of the browser: several at once, with files, and with the pages they serve. No server does any of the work.

It is for Harbour OS, in place of WebContainers, and for any other page that wants it. Whoever uses it sees only the [calls](node-in-a-tab/calls.md), and they are the ones that Harbour OS has already.

- **It is Node, and not something like it.** The library that programs see is Node's own, version 24, unchanged: `fs`, streams, `Buffer`, `http`, how modules are found, and all the rest. In real Node that library stands on a layer written in C++. Only this [layer](node-in-a-tab/layer.md) is ours. Where something is missing in it, the program is told so by name, when it uses it and not when it loads it.
- **A program** runs in a worker of its own, on the browser's own JavaScript. It ends when Node would end it, and with the same exit code.
- **The [kernel](node-in-a-tab/kernel.md)** is the one place that knows which programs there are, who started whom, what is connected to what, which ports are open and who has to be told to stop.
- **[Files](node-in-a-tab/files.md)** lie in memory that all programs share, so that reading one costs next to nothing.
- **[Pages](node-in-a-tab/pages.md)** that a program serves appear at an address of their own, and never at that of the desktop.
- **The [network](node-in-a-tab/network.md)** is what a web page may reach. Where the other side allows web pages, a program notices next to nothing of it.
- **A terminal** is a real one for the programs in it: they know its size, get single keys if they ask for that, and Ctrl+C reaches them.

It follows Node wherever the two could differ, and never the habits of WebContainers.

## It is good enough when

| Version | What works | How quick |
| --- | --- | --- |
| 1 | Programs. In a page with nothing else on it, one can type in a terminal and start them. One program gets with `spawnSync` what another printed, and one reads through a pipe what another writes. Ctrl+C runs a program's own `SIGINT` handler, and every exit code is right | Reading a small file takes 0.05 ms. An empty program is over after 100 ms. One that waits takes 20 MB of memory that it shares with nobody |
| 2 | Pages. A server made with Node's own `http` shows its page in a frame. A second program asks for that page at `http://localhost:PORT` and gets it. Somebody can log in on such a page and stay logged in | A small page is there after 50 ms, from the second time on |
| 3 | npm. The real npm installs Express from the registry, and `node server.js` with Express works as in version 2 | Express is installed in 10 seconds, with nothing kept from before |
| 4 | Everything that Harbour OS's own commands and apps need: its shell, `git`, its terminal programs, `node` alone in a terminal, `worker_threads`, `fork` with messages, WebSockets inside a page, and a home folder that is saved and comes back. With it in place of WebContainers, Harbour OS does all that it did before | A home folder of 200 MB comes back in 3 seconds. After a change to one small file, saving takes no longer than in an empty one. Harbour OS is ready no later than with WebContainers, on the same computer and the same day |
| 5 | Claude Code 2.1.112 starts, holds a conversation and runs a command | It starts no later than with WebContainers, on the same computer and the same day |
| 6 | Vite and a React project, with changes showing by themselves | As for version 5 |

What comes only with a later version fails by name until then, with `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`.

The measure for all of them is Node's own tests, the folder `test/parallel` in its source. Each version says how many of those that concern it pass, and which don't, and why. A test that needs something we said we don't have doesn't count, and is listed.

## What it never does

- Programs in machine code, `.node` files, raw connections to the internet, other users.
- Browsers other than Chrome and Edge, until the first six versions are done.
- In the list of calls that led to a fault, Node's own functions have the names that the browser's V8 gives them, such as `Module._extensions..js` where Node 24 says `Object..js`.
- `console.log` of a promise says `<pending>` even if it is settled already, because a browser doesn't tell. `vm.createContext` gives the same world and not a second one, but code in it sees the variables that it was given.

The [relay](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/through-a-relay.md) comes when its owner has said yes to one. Until then a list for it fails by name.
