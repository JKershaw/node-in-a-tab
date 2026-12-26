# Network

Programs ask the web with Node's own `http`, `https`, `net`, `tls` and `fetch`, and none of these are changed. The outside is there from version 3 on, and `localhost` from version 2 on.

- What they write into a connection to the outside are the bytes of an HTTP request. The layer reads these, has the browser make the request with its own `fetch`, and writes the answer back as if it had come over a wire. So all programs work that speak HTTP/1.1, whichever library they use. For `https` the encryption is the browser's, and the layer only says that it is there.
- Headers that a web page may not send are left out. So are those that make the browser ask first, if the host is known to refuse then: the npm registry allows every web page, but not npm's own extra headers.
- For a package that doesn't exist, the npm registry gives a web page no answer that it may read. So a request that fails there counts as 404, if another one to the registry goes through.
- `Accept-Encoding` is the browser's business. An answer comes unpacked, so its `Content-Encoding` and length are taken out.
- The browser shows only some headers of an answer, unless the other side allows more, and it follows redirects by itself. So a program sees no `Set-Cookie` and often no `ETag`, and where a redirect led instead of the redirect.
- A host that refuses web pages gives `ECONNREFUSED`, with a message that says so in plain words. The browser gives the same error for a host that isn't there. A second request in the mode `no-cors` tells them apart: if it gets through, somebody is there and refuses. If it doesn't, it is `ENOTFOUND`, as in Node. A host on the list for the [relay](https://github.com/JKershaw/canon-research/blob/main/canon/tree/packs/through-a-relay.md) goes through that, encrypted from end to end. There is a list only if whoever uses this gives one, and until its owner has said yes to a relay there is none.
- Anything else that isn't HTTP fails in the same way, and names the host and the port.
- `dns.lookup` gives an address that stands for the name, without asking anybody.
