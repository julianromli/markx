/** Largest original accepted, enforced in the browser and on upload. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024

/**
 * Largest video accepted. Cloudflare rejects request bodies over 100 MB, so
 * this leaves some room.
 */
export const MAX_VIDEO_BYTES = 95 * 1000 * 1000

/** Images and videos an account can store. */
export const STORAGE_LIMIT_BYTES = 2_000_000_000
/** Warn from here on. */
export const STORAGE_WARNING_BYTES = 0.9 * STORAGE_LIMIT_BYTES

/** Most temporary links one request may ask for. */
export const MAX_MEDIA_LINKS = 50

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * How long a removed image can still be restored in the cloud. Past this the
 * cleanup owns it: saves no longer restore it, only a new upload does.
 */
export const ASSET_RETENTION_MS = 7 * DAY_MS

/** Upload again on undo from here on, a day early to allow for clock skew. */
export const REUPLOAD_AFTER_MS = ASSET_RETENTION_MS - DAY_MS
