/**
 * Caches the result of a Sanity read at Cloudflare's edge, so visitor traffic
 * (or someone hammering a page) barely reaches Sanity and can't drain its
 * free monthly quota.
 *
 * Two layers:
 *  - memory, per Worker isolate (works everywhere, including workers.dev)
 *  - Cloudflare's Cache API, per data centre (custom domain only: it does
 *    nothing on *.workers.dev or in local dev)
 *
 * Within `freshFor` seconds a stored copy is used without asking Sanity. After
 * that Sanity is asked again; if it fails (down, or quota blocked), the last
 * good copy is served for up to `staleFor` seconds, so the page keeps working.
 *
 * Only cache data that's the same for every visitor (no cookies, no params).
 */

interface Entry<T> {
  at: number; // ms since epoch, when fetched from Sanity
  value: T;
}

const memory = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

// Cache API keys must be URLs; this host is never actually requested.
const keyUrl = (key: string) => `https://edge-cache.internal/${encodeURIComponent(key)}`;

const edge = (): Cache | undefined =>
  typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;

async function readEdge<T>(key: string): Promise<Entry<T> | undefined> {
  try {
    const res = await edge()?.match(keyUrl(key));
    return res ? ((await res.json()) as Entry<T>) : undefined;
  } catch {
    return undefined;
  }
}

async function writeEdge<T>(key: string, entry: Entry<T>, staleFor: number) {
  try {
    await edge()?.put(
      keyUrl(key),
      new Response(JSON.stringify(entry), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${staleFor}` },
      }),
    );
  } catch {
    // Caching is best effort; the fresh value is still returned.
  }
}

export async function edgeCached<T>(
  key: string,
  opts: { freshFor: number; staleFor: number },
  load: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const isFresh = (e?: Entry<unknown>) => !!e && now - e.at < opts.freshFor * 1000;
  const isUsable = (e?: Entry<unknown>) => !!e && now - e.at < opts.staleFor * 1000;

  let stored = memory.get(key) as Entry<T> | undefined;
  if (isFresh(stored)) return stored!.value;

  const edgeEntry = await readEdge<T>(key);
  if (edgeEntry && (!stored || edgeEntry.at > stored.at)) {
    stored = edgeEntry;
    memory.set(key, edgeEntry);
  }
  if (isFresh(stored)) return stored!.value;

  // One Sanity request per isolate at a time, however many visitors arrive.
  let pending = inflight.get(key) as Promise<T> | undefined;
  if (!pending) {
    pending = (async () => {
      const value = await load();
      const entry: Entry<T> = { at: Date.now(), value };
      memory.set(key, entry);
      await writeEdge(key, entry, opts.staleFor);
      return value;
    })().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }

  try {
    return await pending;
  } catch (err) {
    if (isUsable(stored)) {
      console.warn(`edge-cache: serving stale "${key}"`, err);
      return stored!.value;
    }
    throw err;
  }
}
