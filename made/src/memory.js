// The one SharedArrayBuffer: its lock, its journal and its blocks. NOTES.md says how it is laid out.
// All addresses are in 32-bit words. Whoever changes something does it inside tx().

export const MAX_BYTES = 2 ** 31, FIRST_BYTES = 8 << 20;
export const SLOTS = 256, SLOT0 = 64, SLOT_SIZE = 16;
// Header
const LOCK = 1, JLEN = 2, HEAP_END = 3, PAGES = 4, ORDERS = 5, FREE_MB = 6;
export const ROOT = 7, NEXT_PID = 8, WATCHES = 9, FD_DIR = 10, NEXT_TTY = 11, KEPT = 12, STRAY = 13, BOXES = 14, SAVING = 15;
const LISTS = 16, JOURNAL = 8192, JMAX = 100000, HEAP = 1 << 18;     // the heap begins at 1 MB
// A slot: one running program. Slot 0 is the kernel.
export const S_PID = 0, S_STATE = 1, S_BELL = 2, S_HEAD = 3, S_TAIL = 4, S_FDS = 5, S_SIG = 6, S_TTY = 8, S_UMASK = 9, S_COUNT = 10, S_CWD = 11, S_WRITING = 12, S_MAIN = 13, S_THREADS = 14;     // S_MAIN: for a thread the slot of its program, whose files, folder and terminal it shares
export const RUNNING = 1, ENDED = 2;
const USED = 0x100, MIN = 5, MAX = 26, RESERVE = 4 << 20;

// Kept before a program can replace them
const clock = performance.now.bind(performance), { parse, stringify } = JSON;
const waitAsync = Atomics.waitAsync?.bind(Atomics);          // a program gets one that keeps it alive
export class Errno { constructor(code) { this.code = code; } }        // not an Error: nobody sees it as it is, and it costs nothing
export const fail = (code) => { throw new Errno(code); };

export function createMemory() {
  const sab = new SharedArrayBuffer(FIRST_BYTES, { maxByteLength: MAX_BYTES }), H = new Int32Array(sab);
  H[0] = 0x4e54; H[PAGES] = sab.byteLength >> 16; H[HEAP_END] = HEAP; H[NEXT_PID] = 2;
  H[SLOT0 + S_STATE] = RUNNING; H[SLOT0 + S_PID] = 1;
  return sab;
}

// `me` is the slot, `dead` is called (and never returns) when the kernel has ended this program.
export function makeMemory(sab, me, pid, dead) {
  const H = new Int32Array(sab, 0, HEAP); let slot = SLOT0 + me * SLOT_SIZE;
  const m = { sab, H, slot, me, pid, I: null, U: null };
  let I, U, pages = -1, depth = 0, jn = 0;
  const wakes = new Set(), frees = [];
  function view() { pages = H[PAGES]; const bytes = pages * 65536; m.I = I = new Int32Array(sab, 0, bytes / 4); m.U = U = new Uint8Array(sab, 0, bytes); }
  view();
  // A worker that was made ahead of time learns later which program it is
  m.become = (s, p) => { m.me = me = s; m.pid = pid = p; m.slot = slot = SLOT0 + s * SLOT_SIZE; mine = p * 2; };

  // ---- The lock: 0, or twice the owner's process number, and 1 more when others sleep on it.
  // It is the number and not the slot, because a worker that was ended runs on for a while, and its slot may have a new owner.
  let mine = pid * 2;
  const ownerGone = (c) => { const p = c >> 1; if (p === 1) return false; for (let s = 1, w = SLOT0 + SLOT_SIZE; s < SLOTS; s++, w += SLOT_SIZE) if (H[w + S_PID] === p) return H[w + S_STATE] !== RUNNING; return true; };
  function lockSlow(patience) {
    for (let i = 0; i < 200; i++) if (Atomics.load(H, LOCK) === 0 && Atomics.compareExchange(H, LOCK, 0, mine) === 0) return true;
    const until = patience === undefined ? Infinity : clock() + patience;
    for (;;) {
      const c = Atomics.load(H, LOCK);
      if (c === 0) { if (Atomics.compareExchange(H, LOCK, 0, mine | 1) === 0) return true; continue; }
      if (ownerGone(c)) { if (Atomics.compareExchange(H, LOCK, c, mine | 1) === c) return true; continue; }
      if (clock() > until) return false;
      if (c & 1 || Atomics.compareExchange(H, LOCK, c, c | 1) === c) Atomics.wait(H, LOCK, c | 1, 20);
    }
  }
  const alive = () => !me || (H[slot + S_PID] === pid && H[slot + S_STATE] === RUNNING);
  function lock(patience) {
    if (!alive()) dead();
    if (Atomics.compareExchange(H, LOCK, 0, mine) !== 0 && !lockSlow(patience)) return false;
    if (!alive()) { unlock(); dead(); }                      // before anything else: somebody may have taken it over already
    depth = 1;
    if (pages !== H[PAGES]) view();
    if (H[JLEN]) rollback();                                 // somebody was ended in the middle
    return true;
  }
  function unlock() {
    depth = 0;
    if (Atomics.compareExchange(H, LOCK, mine, 0) !== mine) { if (Atomics.compareExchange(H, LOCK, mine | 1, 0) !== (mine | 1)) return; Atomics.notify(H, LOCK, 1); }
    if (wakes.size) { for (const s of wakes) ring(s); wakes.clear(); }
  }
  const ring = m.ring = (s) => { const b = SLOT0 + s * SLOT_SIZE + S_BELL; Atomics.add(H, b, 1); Atomics.notify(H, b); };
  m.wake = (s) => { wakes.add(s); };
  // Every change of the tree goes through set(), which first writes down what was there.
  // The change counts when the journal's length goes back to 0. Until then the next owner of the lock undoes it.
  const set = m.set = (i, v) => { if (jn >= JMAX) fail('ENOSPC'); const j = JOURNAL + jn * 2; H[j] = i; H[j + 1] = I[i]; H[JLEN] = ++jn; I[i] = v; };
  function rollback() { for (let n = H[JLEN]; n > 0;) { n--; const j = JOURNAL + n * 2; I[H[j]] = H[j + 1]; H[JLEN] = n; } jn = 0; }
  const commit = () => { jn = 0; H[JLEN] = 0; };
  // A stack overflow must come before the lock is taken, and not while it is held.
  const probe = (n) => n ? probe(n - 1) + 1 : 0;
  m.tx = function tx(f, a, b, c, d, e) {
    if (depth) return f(a, b, c, d, e);
    probe(40);
    lock();
    try {
      const r = f(a, b, c, d, e);
      commit();
      // Blocks are given back in steps of their own: nothing may write into a block that an undo would bring back.
      while (frees.length) { release(frees.pop()); commit(); }
      return r;
    } catch (x) { rollback(); frees.length = 0; wakes.clear(); throw x; } finally { unlock(); }
  };
  // The kernel ends a program: with the lock held, so that no change is cut in two.
  m.markEnded = (s) => {
    const w = SLOT0 + s * SLOT_SIZE + S_STATE;
    if (!lock(3000)) { Atomics.store(H, w, ENDED); lock(); }          // it died with the lock in its hand
    H[w] = ENDED; unlock();
  };

  // ---- Blocks: a buddy allocator. The first word of a block says its order and whether it is used.
  // Free: [order, previous, next]. Used: [order | USED, for the owner, contents...]
  function unlink(w, o) {
    const p = I[w + 1], n = I[w + 2];
    if (p) set(p + 2, n); else { set(LISTS + o, n); if (!n) set(ORDERS, I[ORDERS] & ~(1 << o)); }
    if (n) set(n + 1, p);
  }
  function link(w, o) {
    const n = I[LISTS + o];
    set(w, o); set(w + 1, 0); set(w + 2, n);
    if (n) set(n + 1, w); else set(ORDERS, I[ORDERS] | (1 << o));
    set(LISTS + o, w);
  }
  function release(w, o) {
    if (o === undefined) { if (!(I[w] & USED) || I[w] > (USED | MAX)) throw new Error(`Block ${w} was given back twice`); o = I[w] & 0xff; }
    set(FREE_MB, I[FREE_MB] + (1 << (o - 5)));
    while (o < MAX) {
      const b = w ^ (1 << (o - 2));
      if (b < HEAP || b + (1 << (o - 2)) > I[HEAP_END] || I[b] !== o) break;
      unlink(b, o); const upper = Math.max(b, w); set(upper, 0); set(upper + 1, 0); set(upper + 2, 0);      // it is no block any more
      if (b < w) w = b; o++;
    }
    link(w, o);
  }
  function grow(o) {
    const now = pages * 65536, need = Math.max(1 << o, 1 << 20);
    let to = Math.max(now + need, Math.ceil(now * 1.125 / 65536) * 65536);
    to = Math.min(MAX_BYTES, Math.ceil(to / (1 << 20)) * (1 << 20));
    if (to > now) { try { sab.grow(to); } catch { fail('ENOSPC'); } H[PAGES] = to / 65536; view(); }
    if (!extend()) fail('ENOSPC');
  }
  function extend() {
    const end = pages * 16384, from = I[HEAP_END];
    let e = from;
    while (e < end) {
      const o = Math.min(MAX, 31 - Math.clz32(e & -e) + 2, 31 - Math.clz32(end - e) + 2);
      set(HEAP_END, e + (1 << (o - 2)));
      release(e, o); e += 1 << (o - 2);
    }
    return e > from;
  }
  m.available = () => I[FREE_MB] * 32 + (MAX_BYTES - I[HEAP_END] * 4);
  // `data` leaves a reserve, so that messages and closing still work when files have used up everything.
  const allocOrder = m.allocOrder = (o, data) => {
    if (o < MIN) o = MIN;
    if (o > MAX || (data && m.available() - (1 << o) < RESERVE)) fail('ENOSPC');
    let bits;
    while (!(bits = I[ORDERS] >>> o)) { if (I[HEAP_END] < pages * 16384) extend(); else grow(o); }
    let k = o + 31 - Math.clz32(bits & -bits);
    const w = I[LISTS + k];
    unlink(w, k);
    while (k > o) { k--; link(w + (1 << (k - 2)), k); }
    set(w, o | USED); set(w + 1, 0); set(w + 2, 0);           // the third word too: its new owner writes without a journal, and an undo needs it
    set(FREE_MB, I[FREE_MB] - (1 << (o - 5)));
    return w;
  };
  m.alloc = (bytes, data) => allocOrder(32 - Math.clz32(bytes + 7), data);
  m.free = (w) => { if (w) frees.push(w); };
  m.room = (w) => (1 << (I[w] & 0xff)) - 8;               // bytes that fit into a block

  // ---- Mailboxes: [order, length in bytes, next, contents]. A question to the kernel, an answer, a signal, an exit.
  const enc = new TextEncoder(), dec = new TextDecoder();
  m.post = (s, message) => m.tx(() => {
    const b = enc.encode(stringify(message)), at = SLOT0 + s * SLOT_SIZE;
    if (I[at + S_STATE] !== RUNNING) return false;
    if (b.length > (2 << 20)) fail('E2BIG');
    const w = m.alloc(b.length + 4);
    I[w + 1] = b.length; I[w + 2] = 0; U.set(b, (w + 3) * 4);      // new and unknown to all until it is linked
    const tail = I[at + S_TAIL];
    set(tail ? tail + 2 : at + S_HEAD, w); set(at + S_TAIL, w); set(at + S_COUNT, I[at + S_COUNT] + 1);
    wakes.add(s); return true;
  });
  m.take = () => {                                         // the next message for me, or undefined
    if (!Atomics.load(H, slot + S_HEAD)) return undefined;
    const b = m.tx(() => {
      const w = I[slot + S_HEAD]; if (!w) return undefined; const n = I[w + 2];
      set(slot + S_HEAD, n); if (!n) set(slot + S_TAIL, 0); set(slot + S_COUNT, I[slot + S_COUNT] - 1);
      m.free(w); return U.slice((w + 3) * 4, (w + 3) * 4 + I[w + 1]);
    });
    return b && parse(dec.decode(b));
  };
  m.lastMessage = (s) => { const w = I[SLOT0 + s * SLOT_SIZE + S_TAIL]; return w ? dec.decode(U.slice((w + 3) * 4, (w + 3) * 4 + I[w + 1])) : ''; };
  // The bell: sleep until something has happened since `seen`.
  m.seen = () => Atomics.load(H, slot + S_BELL);
  m.sleep = (seen, ms) => Atomics.wait(H, slot + S_BELL, seen, ms);
  m.later = (seen) => waitAsync(H, slot + S_BELL, seen);
  return m;
}
