# Pages

What a program serves on a port can be looked at in a frame.

- Each port has an address of its own, on another origin than the page that uses all this. So nothing in there can reach the desktop, its files or its other pages, and what a program's page keeps in the browser belongs to it alone.
- On a developer's computer that is `http://PORT--NAME.localhost:NUMBER`, because browsers treat every name before `.localhost` as an origin of its own. Where it is hosted, it is a second domain with a star in front, such as `*.example.net`. If there is none, everything but showing pages works, and it says so.
- There, a small page and a service worker are all that a server has to give. The service worker passes each request on to the kernel, and the kernel to the program, as if it had come over a wire: method, address, headers and body as bytes, in pieces, in both directions. An answer that goes on for hours is passed on as it comes.
- The browser ends a service worker whenever it likes. A new one asks for its connection again, and no request is lost because of that.
- A WebSocket to the same port works from inside the page, from version 4 on, because a script at the start of the page puts it through the same connection.
- **Several tabs** of one browser may each run a program on the same port, and then share its address. Each frame shows what the program in its own tab gives, also when two tabs load the same address in the same moment.
- The program sees `Host` as `localhost:PORT`.
- **Cookies.** The browser doesn't let a service worker set or read any. So the kernel keeps those of each port, by the rules for their time, path and `HttpOnly`, and as if the page had come over `https`, and adds them to each request. A script at the start of the page gives it a `document.cookie` that works. They are gone when the runtime ends.
- To what a program answers, these headers are added: `Cross-Origin-Embedder-Policy: credentialless`, `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: cross-origin`. Without the last one, the frame stays empty. A rule against being shown in a frame is taken out. [Our script](#our-script) goes at the start of each HTML page, and the length and the `Content-Security-Policy` are changed so that it may run. Where a `Content-Security-Policy` names the program's own port on `localhost`, it gets the address that the page has here, as `Location` does. Nothing else is changed.

## Our script

It goes in front of everything in each HTML page, with what [addToPages](calls.md) has added, and the page doesn't notice it.

- A page that comes compressed, as `gzip`, `deflate` or `br`, gets it too. It is taken apart for that and goes on uncompressed, without `Content-Encoding`.
- The page's letters stay what they are. Our script is written in plain ASCII, stands behind a byte order mark if there is one, and is no reason for the browser to guess another charset: if neither the header nor the page says which one it is, the page looks as it would have without our script.
- A page that is sent in pieces still arrives in pieces.
- Where the page requires Trusted Types, our script uses none of the places that they guard. The page's own scripts run as they would without it, and so does what the page itself allows.
- It wraps `Worker` and `SharedWorker` only to hear of errors. A worker starts, fails and ends as it would without that, also a module, one from a `blob:` address and one that a rule of the page forbids.
