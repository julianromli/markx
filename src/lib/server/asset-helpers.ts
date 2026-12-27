export const ASSET_RETENTION_DAYS = 7
export const ASSET_CLEANUP_CONCURRENCY = 8
export const ASSET_COPY_CONCURRENCY = 6

export function assetKey(userId: string, imageId: string): string {
  return `users/${userId}/images/${imageId}`
}
