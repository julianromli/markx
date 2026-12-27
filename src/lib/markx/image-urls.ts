/**
 * Object URLs for board previews, shared by every mount of the same image.
 * They live as long as the page: previews are small, and reusing the URL
 * lets the browser reuse the decoded bitmap when a folder is reopened.
 */
const objectUrls = new Map<string, string>()

export function getCachedImageUrl(assetId: string): string | undefined {
  return objectUrls.get(assetId)
}

export function cacheImageUrl(assetId: string, blob: Blob): string {
  const cached = objectUrls.get(assetId)
  if (cached) return cached
  const url = URL.createObjectURL(blob)
  objectUrls.set(assetId, url)
  return url
}

/** Public URL of an asset on a shared board (see `shared-board-asset.ts`). */
export function sharedAssetUrl(shareToken: string, assetId: string): string {
  return `/s/${encodeURIComponent(shareToken)}/asset/${encodeURIComponent(assetId)}`
}
