# Calls

What a page does with it. All of this is firm. These are the calls that Harbour OS has for every runtime.

`import { start } from './dist/node-in-a-tab.js'`, and `await start({ name, onStage, relay, pages })` gives an object with everything below. `/home/NAME` is the home folder. `onStage` gets a sentence for each step. If it can't start, it fails after 30 seconds at most, with a reason that a person can read. `relay` and `pages` are optional: `{ hosts, module, answer, refused }`, as [Network](network.md) says, and the domain for [pages](pages.md).

| Call | What it does |
| --- | --- |
| `run({ command, args, folder, env, size })` | Starts a program and gives a promise of it, kept as soon as it is alive. `size` is `{ cols, rows }`, and gives it a terminal. A command `shell` is `sh`. Without `folder` it is the home folder. `env` is added to `HOME`, `PATH`, `USER`, `TERM` and `LANG`. A command that doesn't exist is a program that says so and ends with 127, and a file that isn't marked for running one that ends with 126. If `folder` doesn't exist, there is no program: the promise fails with `ENOENT` |
| `onPort(fn)` | `fn({ port, open, address, program })` each time a port opens or closes. Before it says that one has opened, it asks it for `/` once with `GET`, as a browser would, and waits up to 2 seconds. One that answers 426 isn't reported, neither when it opens nor when it closes, whatever else it says in that answer and however slowly it comes, and one that says nothing is reported then. `program` is what `run` returned, however deep inside it the server is |
| `onLink(fn)` | `fn(address)` when a program runs `xdg-open` or `open` |
| `files` | `read(path)` gives bytes, `write(path, data)` takes bytes or text, `list(path)` gives `{ name, folder }` for each thing, `makeFolder(path)`, `rename(from, to)`, `remove(path)`, `watch(path, fn)` |
| `save({ apart, without })` and `restore({ pieces, apart, without })` | The home folder as `Blob`s, and back, as [Files](files.md#keeping-them) says. From version 4 on |
| `onNoAnswer(fn)` | `fn({ host, program, why })` when a program's request to another computer gets no answer. `why` is `refuses` if the host is there and refuses web pages, and `gone` if nobody is there. One host is told of once a second at most for each program. A request that then goes through the relay after all isn't told of |
| `onPageError(fn)` | `fn({ port, kind, message, where })` when something goes wrong in a page that a program serves. `kind` is `error`, `promise` or `logged`, and `where` is the file and the line, such as `app.js:12`, if known. What goes wrong in a worker of that page, or in a frame inside it that the same port serves, counts too, and each thing is told of once |
| `addToPages(script)` | Puts a script at the start of every page that programs serve from now on, as [Pages](pages.md#our-script) says |
| `figures()` | A promise of `{ memory, most, programs }`. `memory` is how many bytes all of it uses and `most` how many it can have, each `null` if the browser doesn't tell. `programs` has `{ pid, parent, command, folder, since }` for every process that is alive, `parent` being the `pid` of the one that started it or `null`, `command` its command line, `folder` the full path of the folder in which it was started, and `since` when it began, in milliseconds. Asking takes less than 50 milliseconds, however many files there are, and what takes the browser longer to say is the number from the last time |
| `stop()` | Ends everything. `start` works again without loading the page anew |

What `run` gives, also for a program that has ended before the promise is kept: then `ended` is done already, and `onOutput` still gives everything that it printed.


| Part | What it does |
| --- | --- |
| `onOutput(fn)` | Text as it is printed, normal output and errors together in the order in which they came. Whole characters only, from the very first piece, even if `onOutput` was called later |
| `write(text)` | Types into the program |
| `end()` | Ends its input. In a terminal it does nothing |
| `resize({ cols, rows })` | Tells it the size of its terminal |
| `ask()` and `force()` | `SIGTERM` and `SIGKILL`, to it and all it started |
| `pid` | The number of its process |
| `ended` | A promise of `{ code }`. After `stop()` the code is 137 |

- Every call that takes a function gives back another one, which ends it. The others give a promise, and fail with an `Error` whose `code` is Node's.
- Paths are full paths. The page may read and write everything, whatever the marks say. Writing into a folder that doesn't exist makes it, with those above it. `makeFolder` does the same, and is content if it is there already. `remove` takes a folder with all that is in it.
- `watch` says only that something has changed in or below a folder. Whoever asked goes and looks.
- It is a folder of plain files, built with `npm install && npm run build` into `dist/`. `node serve.js` serves it with a page for trying it on `PORT`, or 3000. The page is at `/` and the folder at `/dist/`, so `./dist/node-in-a-tab.js` works from there too. All answers have the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`.
- The page for trying has a terminal with `sh` in it, which has the keyboard when the page opens, a list of the open ports, and a frame that shows the page of the port that opened last. `globalThis.runtime` is the object, so that a test can use it.
