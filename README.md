# Node in a tab

Real Node 24 programs, running inside a tab of the browser: several at once, with files, a terminal, npm, and the web pages they serve. No server does any of the work.

The library that programs see is Node's own. Only the layer below it, which in Node is written in C++, is ours.

```js
import { start } from './dist/node-in-a-tab.js';

const tab = await start({ name: 'me' });
await tab.files.write('/home/me/hello.js', 'console.log("Hello from", process.version)');
const program = await tab.run({ command: 'node', args: ['hello.js'], folder: '/home/me' });
program.onOutput((text) => console.log(text));
await program.ended;
```

All the calls are in [calls.md](canon/node-in-a-tab/calls.md).

## Try it

```bash
cd made
npm install
npm run build
node serve.js
```

Then open http://localhost:3000 in Chrome or Edge. It needs no other browser and no account.

## What works, and what doesn't

- Child processes, pipes, signals, workers, `http`, WebSockets, `zlib`, `crypto`, npm, `git clone`, and Python for small jobs.
- 2,694 of the 2,878 tests of Node's own that apply to it. The other 184 are listed in [node-tests.txt](made/node-tests.txt).
- Programs in machine code don't run, nor do `.node` files. There are no raw connections to the internet, and a program reaches only the sites that allow web pages.
- `git push` to GitHub works if the page brings a relay ([calls.md](canon/node-in-a-tab/calls.md)), because GitHub refuses web pages.

The full list is in the [notes](made/NOTES.md). It is young, and an experiment.

## How it is made

It was built with [Canon](https://github.com/JKershaw/canon-research): people write pages that say what should be true, and AI builds from those pages and checks the result.

| Folder | What is in it |
| --- | --- |
| [`canon`](canon/node-in-a-tab.md) | The pages. To change what it does, start here |
| [`made`](made/NOTES.md) | What was built from them, and the code of others that it needs |
| [`tests`](tests/README.md) | Tests written from the pages by somebody who hadn't seen the code |
| `standin` | The same calls on top of real Node, to show that a test is right |
| `trial` | What was tried before the first version was built |

## Licence

[MIT](LICENSE) for what is ours. What others made keeps its own licence, which is beside it or inside its package: Node, npm, pnpm, Yarn, Brotli, OpenSSL, Python and the fonts.

This project isn't made by, or connected with, the Node.js project or the OpenJS Foundation. Node.js is a trademark of the OpenJS Foundation.
