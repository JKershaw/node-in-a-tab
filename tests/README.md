# Tests for Node in a tab

`node run.cjs FOLDER [NAME…]` starts `serve.js` in FOLDER on a free port and runs all tests in one browser, or those that are named.
It works from any folder. `VERSION=1` runs only those of version 1. Each version takes less than two minutes.
It prints `ok NAME` or `FAIL NAME: what went wrong`, then how many of how many for each version, and ends with 0 if all are well.
It needs Playwright with its Chromium, and for version 3 a way to registry.npmjs.org. The memory test reads `/proc`, so it needs Linux.

The tests are in `v1-*.cjs`, `v2-*.cjs` and `v3-*.cjs`, and what they have in common is in `lib.cjs`.

## The stand-in

`../standin` has the same page and calls, but runs every program with the real Node. It shows that a test is right:
one that fails there is wrong, except those about speed. `node run.cjs ../standin` tries it.
It needs Linux, root (for `unshare`, `mount` and `setpriv`), `bash` and `python3`, and a real Node 24.24.0 with its npm beside it:
`REAL_NODE=/path/to/bin/node`.

`node ../standin/break.cjs [NAME…]` breaks it in one place after the other, and shows which tests notice.
