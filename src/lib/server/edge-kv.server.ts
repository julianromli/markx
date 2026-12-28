/**
 * Small facts kept in Workers KV so that checking them never wakes the Neon
 * compute. Every wake is billed for at least the 5-minute autosuspend window,
 * even when the query itself takes a millisecond.
 *
 * These are hints. Postgres stays the source of truth: a missing, late, or
 * failed marker may cost a database query or delay a notice, never data. All
 * helpers therefore swallow KV errors (including an exhausted daily quota).
 *
 * The keys share the MCP OAuth namespace, whose library only uses the
 * `client:`, `grant:` and `token:` prefixes.
 */
const versionKey = (userId: string) => `markx:workspace-version:${userId}`
const PURGE_DUE_KEY = "markx:asset-purge-due"

/** The shortest KV allows, so another location sees a new version soon. */
const VERSION_CACHE_TTL_S = 30
/**
 * Copies of public boards are kept for a day and compared with this marker, so
 * it must live longer than they do (see `public-board-cache.server.ts`).
 */
const VERSION_EXPIRATION_TTL_S = 25 * 60 * 60
/**
 * Open tabs trust a marker only this long. It bounds how long it can be wrong
 * for them, after a failed write or when two writes land out of order. Short
 * costs little: by then the 15-minute JWT has usually expired too, and
 * renewing it wakes the database anyway.
 */
const VERSION_TRUST_MS = 60 * 60 * 1000
/** KV accepts one write per second for each key. */
const WRITE_RETRY_MS = 1100

async function readNumber(
  key: string,
  options?: { cacheTtl: number }
): Promise<number | null> {
  const { env } = await import("cloudflare:workers")
  const value = Number((await env.OAUTH_KV.get(key, options)) ?? Number.NaN)
  return Number.isFinite(value) ? value : null
}

async function writeNumber(
  key: string,
  value: number,
  options?: KVNamespacePutOptions,
  /** Asked before a retry: true when the stored value made this one obsolete. */
  isObsolete?: (stored: number) => boolean
): Promise<void> {
  try {
    const { env } = await import("cloudflare:workers")
    const put = () => env.OAUTH_KV.put(key, String(value), options)
    try {
      await put()
    } catch {
      await new Promise((resolve) => setTimeout(resolve, WRITE_RETRY_MS))
      const stored = isObsolete ? await readNumber(key) : null
      if (stored !== null && isObsolete?.(stored)) return
      await put()
    }
  } catch (error) {
    console.warn(
      `[markx kv] could not write ${key.split(":", 2).join(":")}`,
      error
    )
  }
}

/** Finish KV work after the response, so it adds no latency to a save. */
async function inBackground(work: () => Promise<void>): Promise<void> {
  const { waitUntil } = await import("cloudflare:workers")
  waitUntil(work())
}

/** The version for a tab's own check, or null to ask Postgres. */
export async function readWorkspaceVersionMarker(
  userId: string
): Promise<number | null> {
  try {
    const { env } = await import("cloudflare:workers")
    const { value, metadata } = await env.OAUTH_KV.getWithMetadata<{
      at: number
    }>(versionKey(userId), { cacheTtl: VERSION_CACHE_TTL_S })
    if (metadata && Date.now() - metadata.at > VERSION_TRUST_MS) return null
    const version = Number(value ?? Number.NaN)
    return Number.isFinite(version) ? version : null
  } catch {
    return null
  }
}

/**
 * The last version announced within {@link VERSION_EXPIRATION_TTL_S}. Null
 * means that nothing was saved in that time, or that KV is unavailable.
 */
export function readLatestWorkspaceVersion(
  userId: string
): Promise<number | null> {
  return readNumber(versionKey(userId), {
    cacheTtl: VERSION_CACHE_TTL_S,
  }).catch(() => null)
}

/**
 * Announce a committed workspace version. Call it after every committed write
 * to `workspaces`.
 */
export function publishWorkspaceVersion(
  userId: string,
  version: number
): Promise<void> {
  return inBackground(() =>
    writeNumber(
      versionKey(userId),
      version,
      {
        expirationTtl: VERSION_EXPIRATION_TTL_S,
        metadata: { at: Date.now() },
      },
      (stored) => stored >= version
    )
  )
}

/**
 * When the oldest soft-deleted asset becomes due, or null if none is known.
 * Reads as already due while KV is unavailable, so the cleanup still runs.
 */
export function readAssetPurgeDue(): Promise<number | null> {
  return readNumber(PURGE_DUE_KEY).catch(() => 0)
}

/**
 * Note that an asset was soft-deleted. An earlier due time is kept. If KV could
 * not be read, that time is unknown, so the next cron runs and works it out.
 */
export function noteAssetPurgeDue(dueAt: number): Promise<void> {
  return inBackground(() =>
    readAssetPurgeDue().then((known) =>
      known ? undefined : writeNumber(PURGE_DUE_KEY, known ?? dueAt)
    )
  )
}

/** Replace the due time after a purge. */
export function resetAssetPurgeDue(dueAt: number): Promise<void> {
  return writeNumber(PURGE_DUE_KEY, dueAt)
}
