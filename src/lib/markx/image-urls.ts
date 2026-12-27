/**
 * Object URLs for board previews, shared by every mount of the same image.
 * Reusing a URL lets the browser reuse the decoded bitmap when a folder is
 * reopened. URLs in use are kept; unused ones are revoked oldest first past
 * a cap, so deleted images and visited boards do not hold memory forever.
 */
const MAX_IDLE_URLS = 100

const objectUrls = new Map<string, string>()
const users = new Map<string, number>()

export function getCachedImageUrl(assetId: string): string | undefined {
  return objectUrls.get(assetId)
}

export function cacheImageUrl(assetId: string, blob: Blob): string {
  const cached = objectUrls.get(assetId)
  if (cached) return cached
  const url = URL.createObjectURL(blob)
  objectUrls.set(assetId, url)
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
    const url = objectUrls.get(assetId)
    if (!url) return
    // Reinsert as the newest: Map order is the eviction order.
    objectUrls.delete(assetId)
    objectUrls.set(assetId, url)
    revokeIdleUrls()
  }
}

function revokeIdleUrls(): void {
  const idle = [...objectUrls].filter(([assetId]) => !users.has(assetId))
  for (const [assetId, url] of idle.slice(
    0,
    Math.max(0, idle.length - MAX_IDLE_URLS)
  )) {
    URL.revokeObjectURL(url)
    objectUrls.delete(assetId)
  }
}

/** Public URL of an asset on a shared board (see `shared-board-asset.ts`). */
export function sharedAssetUrl(shareToken: string, assetId: string): string {
  return `/s/${encodeURIComponent(shareToken)}/asset/${encodeURIComponent(assetId)}`
}
