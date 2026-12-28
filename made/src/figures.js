// How much memory all of it uses. Only a document can ask the browser that, and an answer takes it 10 to 60 seconds.

// Run in the document in which the workers are: the frame of the kernel, or the page itself
export const measure = async () => (await performance.measureUserAgentSpecificMemory()).breakdown.map(({ bytes, attribution }) => ({ bytes, workers: attribution.filter((a) => a.scope === 'DedicatedWorkerGlobalScope').map((a) => a.url) }));
export const limit = () => performance.memory?.jsHeapSizeLimit ?? null;

// What a worker has of its own that the browser didn't tell of: a waiting program has 4 to 5 MB
const UNTOLD = 5 << 20;
// The sum without what all workers share. The browser counts that anew for each of them, so it is taken away from each, and whoever wants the
// whole adds it once. `before` and `after` are its size around the measuring, because it grows and nobody says when a worker was looked at.
// A worker that sleeps, as every shell does that waits for a key, can't answer the browser, which leaves it out after a minute. So `number`
// says how many there are, and for each that is missing a usual size is taken.
// `ours`: the addresses of our workers, if there are other things in that document too
export function withoutShared(parts, { before, after, number, ours }) {
  let sum = 0, seen = 0;
  for (const { bytes, workers } of parts) {
    if (ours && !workers.some((w) => ours.includes(w))) continue;
    if (!workers.length) sum += bytes; else if (bytes >= before) { seen++; sum += bytes - (bytes >= after ? after : before); }
  }
  return sum + Math.max(0, number - seen) * UNTOLD;
}
