// Which of Node's tests don't count for version 5, and why. The first rule that fits is the reason.
const N = 'needs programs in machine code or the inside of V8, which a browser doesn\'t give';
exports.rules = [
  // by name
  [/^test-(https|tls|dgram|http2|quic|cluster|h2|c-ares|diagnostics-channel-tls|double-tls|ssl|socket-(?=.*(?:tls|udp)))/, 'a server for https, http2, dgram or cluster: raw connections and keys, which aren\'t there'],
  [/^test-(zlib-zstd|zstd)/, 'Zstandard isn\'t named by the pages'],
  [/^test-(webstorage|sqlite|inspector|debugger|snapshot|single-executable|sea|v8-(?!serdes)|heap|permission|ffi|wasi|shadow-realm|embed|cpu-prof|heap-prof|coverage|node-output|report|trace|watch-mode|runner|test-runner|npm|corepack|startup|addon|napi|node-api|abort-fatal|macos|windows|openssl|fips|code-cache|compile-cache|bootstrap-modules|build|gc-|fips|temporal|jit|max-old|memory-usage-emfile|perf-gc|perf-hooks-(histogram|eventloopdelay)|performance-gc|performance-eventlooputil|histogram|process-(get-builtin-module|ref-unref)-none|asyncresource-bind-none|web-locks|locks|env-newprotomethod-remove|tojson-perf)/, 'something that isn\'t there at all (inspector, heap snapshots, sea, sqlite, coverage, node --test, permissions)'],
  [/abort-on-uncaught|uncaught-exception-abort/, 'needs `ulimit` and a core dump'],
  [/^test-(vm-(proxies|harmony-symbols|codegen|measure-memory|timeout|sigint|context-async-script|cached-data|module-cached-data|module-basic)|util-promisify|internal-util-helpers|util-sigint-watchdog)/, 'needs a second world, or a stop from outside after some time, and vm.createContext gives the same world, as the page says'],
  [/^test-(cli-print-promise|intl-v8BreakIterator)/, 'needs to know whether a promise is settled, or something of V8 that browsers don\'t have, as the page says'],
  [/^test-(stream-wrap|wrap-js-stream|source-map-enable|set-http)\b/, 'also needs something of a later version: tls or coverage'],
  // by what is in them
  [/require\(['"](?:node:)?(?:https|http2|tls|dgram|cluster|quic)['"]\)|from ['"](?:node:)?(?:https|http2|tls|dgram|cluster|quic)['"]/, 'a server for https, http2, dgram or cluster: raw connections and keys, which aren\'t there', 'text'],
  [/[zZ]std/, 'Zstandard isn\'t named by the pages', 'text'],
  [/dns[^\n]*\.(?:resolve(?:4|6|Any|Mx|Ns|Txt|Srv|Soa|Ptr|Cname|Caa|Naptr|Tlsa)?|reverse)\(|common\/dns/, 'asks a DNS server, which a web page can\'t', 'text'],
  [/require\(['"](?:node:)?(?:inspector|inspector\/promises|sqlite|wasi|internal\/test\/heap)['"]\)|from ['"](?:node:)?(?:inspector|sqlite|wasi)['"]|common\/(?:heap|inspector-helper|debugger|sea|wasi)/, 'inspector, sqlite, wasi or heap snapshots', 'text'],
  [/%[A-Z]\w+\(|allow-natives-syntax|\bbuild\/Release\b|process\.dlopen|\.node['"]|--jitless|--harmony|--abort-on-uncaught|--expose[-_]gc|onGC|checkIfCollectable|global(?:This)?\.gc|gcUntil|common\/gc|--heapsnapshot|--cpu-prof|--trace-|--prof|--build-snapshot|--permission|--inspect|--max-old|--max-semi|--v8-pool|--stack[-_]size|--interpreted|--experimental-(?:sea|wasm|eventsource|websocket|quic|ffi)|--test\b|--watch\b|--run\b/, N, 'text'],
  [/internalBinding\(['"](?:tls_wrap|heap_utils|v8|trace_events|inspector|udp_wrap|js_stream)['"]\)/, 'a binding of a later version', 'text'],
  [/\/proc\/(?!self\/fd)/, 'reads /proc, which isn\'t there, as the page says', 'text'],
  [/head -2|sleep 0\.5|id -G|(?:spawn|exec|execFile)(?:Sync)?\(\s*['"](?:sleep|grep|sed|ps|tail|head|wc|kill|which|date|awk|cut|sort)\b|python|\bbash\b|\bcygwin\b|\bmkfifo\b|common\.isWindows\)\s*\{?\s*common\.skip.*only|\bsudo\b/i, 'needs other programs of Linux', 'text'],
];
