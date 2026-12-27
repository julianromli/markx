/**
 * Object URLs for board previews, shared by every mount of the same image.
 * Reusing a URL lets the browser reuse the decoded bitmap when a folder is
 * reopened. URLs in use are kept; unused ones are revoked oldest first past
 * a cap, so deleted images and visited boards do not hold memory forever.
 */
const MAX_IDLE_URLS = 100
/** A URL handed out this recently may be rendering, but not retained yet. */
const IDLE_GRACE_MS = 10_000

/** In order of last use, oldest first. */
const entries = new Map<string, { url: string; usedAt: number }>()
const users = new Map<string, number>()

function touch(assetId: string, url: string): string {
  entries.delete(assetId)
  entries.set(assetId, { url, usedAt: Date.now() })
  return url
}

export function getCachedImageUrl(assetId: string): string | undefined {
  const entry = entries.get(assetId)
  return entry && touch(assetId, entry.url)
}

export function cacheImageUrl(assetId: string, blob: Blob): string {
  const cached = getCachedImageUrl(assetId)
  if (cached) return cached
  const url = touch(assetId, URL.createObjectURL(blob))
  revokeIdleUrls()
  return url
}

/** Keep an asset's URL, present or future, until the returned release runs. */
export function retainImageUrl(assetId: string): () => void {
  users.set(assetId, (users.get(assetId) ?? 0) + 1)
  return () => {
    const remaining = (users.get(assetId) ?? 1) - 1
    if (remaining > 0) {
      users.set(assetId, remaining)
      return
    }
    users.delete(assetId)
    getCachedImageUrl(assetId)
    revokeIdleUrls()
  }
}

function revokeIdleUrls(): void {
  const idle = [...entries].filter(([assetId]) => !users.has(assetId))
  const excess = idle.slice(0, Math.max(0, idle.length - MAX_IDLE_URLS))
  for (const [assetId, { url, usedAt }] of excess) {
    if (Date.now() - usedAt < IDLE_GRACE_MS) return
    URL.revokeObjectURL(url)
    entries.delete(assetId)
  }
}

/** Public URL of an asset on a shared board (see `shared-board-asset.ts`). */
export function sharedAssetUrl(shareToken: string, assetId: string): string {
  return `/s/${encodeURIComponent(shareToken)}/asset/${encodeURIComponent(assetId)}`
}
