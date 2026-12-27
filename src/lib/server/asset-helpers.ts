export const ASSET_RETENTION_DAYS = 7
/** Rows purged per transaction. R2 deletes up to 1000 keys per call. */
export const ASSET_CLEANUP_BATCH = 200
export const ASSET_COPY_CONCURRENCY = 6

export function assetKey(userId: string, imageId: string): string {
  return `users/${userId}/images/${imageId}`
}
