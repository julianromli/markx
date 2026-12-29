/**
 * Responses kept in the Cloudflare location that made them (Cache API), which
 * costs no KV or R2 read. Other locations keep their own, so nothing here can
 * be dropped early: store only what may be as old as its `ttlSeconds`.
 *
 * Does nothing on `workers.dev`, and so in branch previews. A failing cache
 * only means that the caller reads from the source.
 */
const CACHE_NAME = "markx"

/**
 * The key of an entry. It has to be a URL on the app's own origin, but nothing
 * is served there. `id` can come from users, so it is a query value: in a path,
 * `..` would turn it into the key of another entry.
 */
export function edgeCacheKey(
  origin: string,
  kind: "board-files" | "image",
  id: string
): string {
  return `${origin}/edge-cache/${kind}?id=${encodeURIComponent(id)}`
}

export async function readEdgeCache(
  url: string
): Promise<Response | undefined> {
  try {
    return await (await caches.open(CACHE_NAME)).match(url)
  } catch {
    return undefined
  }
}

/** Store a copy after the response was sent. Takes over `response`. */
export async function writeEdgeCache(
  url: string,
  response: Response,
  ttlSeconds: number
): Promise<void> {
  const copy = new Response(response.body, response)
  // The cache refuses private responses.
  copy.headers.set("Cache-Control", `public, max-age=${ttlSeconds}`)
  const store = async () => {
    try {
      await (await caches.open(CACHE_NAME)).put(url, copy)
    } catch {
      // The next request reads from the source again.
      await copy.body?.cancel().catch(() => {})
    }
  }
  const { waitUntil } = await import("cloudflare:workers")
  waitUntil(store())
}
