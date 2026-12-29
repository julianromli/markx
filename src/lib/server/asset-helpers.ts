/** Keys that R2 deletes per call. */
export const R2_DELETE_LIMIT = 1000
/** Rows purged per transaction, at most {@link R2_DELETE_LIMIT}. */
export const ASSET_CLEANUP_BATCH = 200
export const ASSET_COPY_CONCURRENCY = 6

export function assetKey(userId: string, imageId: string): string {
  return `users/${userId}/images/${imageId}`
}
