import { openDB } from "idb"
import type { DBSchema, IDBPDatabase } from "idb"
import { nanoid } from "nanoid"

import { dataUrlToBlob } from "@/lib/data-url"

import { createDemoState } from "./seed"
import type { MarkxState } from "./types"

const DB_NAME = "markx-db-v2"
const DB_VERSION = 3
const IMAGES_STORE = "images"
const SYNC_STORE = "sync"

/**
 * Meta store keys.
 *
 * - `state` — the guest (logged-out) workspace state. Kept for backward
 *   compatibility with v2 databases and so the guest demo works offline.
 * - `user:{userId}:state` — per-user cached workspace state, used for
 *   instant load on repeat visits and full offline editing.
 */
const GUEST_STATE_KEY = "state"
const userStateKey = (userId: string) => `user:${userId}:state`

/**
 * Sync store keys (all scoped per-user so switching accounts never mixes
 * pending writes or versions).
 *
 * - `cloudVersion:{userId}` — last known cloud `version` for optimistic
 *   locking. Updated after every successful save.
 * - `guestImported:{userId}` — `"1"` once first-login bootstrap against the
 *   cloud has completed for this user (guest import committed, or cloud
 *   load / cloud-wins resolved). Prevents re-importing on later logins.
 * - `unsentEdits:{userId}` — latest state awaiting sync, with the cloud state
 *   it was edited from. Absent means no pending write.
 * - `pendingSnapshot:{userId}` — the same from older app versions, without
 *   the cloud state. Read once, never written.
 * - `sharedEdits:{userId}:{boardId}:{tabId}` — edits of a shared board the
 *   server has not confirmed yet, one record per open view of the board.
 * - `pendingDeletedImageIds:{userId}` — accumulated image IDs removed since
 *   the last successful sync, so the server can soft-delete them.
 * - `assetQueue:{userId}:{imageId}` — one record per image waiting to be
 *   uploaded to R2. The bytes stay in the images store, so queueing a large
 *   original never rewrites the rest of the queue.
 * - `assetQueue:{userId}` — legacy: one array holding every pending image as
 *   a data URL. Split into the records above on first read.
 * - `lastUserId` — last successfully attached authenticated user on this
 *   device, so revisit can paint from the per-user cache before
 *   `getSession()` resolves.
 */
const cloudVersionKey = (userId: string) => `cloudVersion:${userId}`
const guestImportedKey = (userId: string) => `guestImported:${userId}`
const pendingSnapshotKey = (userId: string) => `pendingSnapshot:${userId}`
const unsentEditsKey = (userId: string) => `unsentEdits:${userId}`
const pendingDeletedKey = (userId: string) => `pendingDeletedImageIds:${userId}`
const sharedEditsKey = (userId: string, boardId = "", tabId = "") =>
  ["sharedEdits", userId, boardId, tabId].filter(Boolean).join(":")
const ASSET_QUEUE_PREFIX = "assetQueue:"
const legacyAssetQueueKey = (userId: string) => `${ASSET_QUEUE_PREFIX}${userId}`
const assetQueueKey = (userId: string, imageId: string) =>
  `${ASSET_QUEUE_PREFIX}${userId}:${imageId}`
const keysWithPrefix = (prefix: string) =>
  IDBKeyRange.bound(prefix, `${prefix}\uffff`)
const assetQueueRange = (userId: string) =>
  keysWithPrefix(assetQueueKey(userId, ""))
const LAST_USER_ID_KEY = "lastUserId"

type LegacyStoredState = Omit<MarkxState, "notes" | "images"> &
  Partial<Pick<MarkxState, "notes" | "images">>

function normalizeStoredState(state: MarkxState): MarkxState {
  const legacyState: LegacyStoredState = state
  return {
    ...state,
    notes: legacyState.notes ?? [],
    images: legacyState.images ?? [],
  }
}

export type PendingAsset = {
  imageId: string
  mime: string
  /** Upload after the workspace is saved, so a large file never delays it. */
  deferred?: boolean
  /**
   * When it was queued or its image last left the board (ms). Absent on
   * entries from older versions.
   */
  queuedAt?: number
}

type LegacyPendingAsset = { imageId: string; mime: string; dataUrl: string }

interface MarkxDB extends DBSchema {
  meta: {
    key: string
    value: MarkxState
  }
  images: {
    key: string
    value: Blob
  }
  sync: {
    key: string
    value: unknown
  }
}

let dbPromise: Promise<IDBPDatabase<MarkxDB>> | null = null

/**
 * One shared connection. Opening per call made every write wait for an
 * async open, so a save started on page hide could lose the race to unload.
 */
function openMarkxDatabase(): Promise<IDBPDatabase<MarkxDB>> {
  dbPromise ??= openMarkxDatabaseUncached().catch((err: unknown) => {
    dbPromise = null
    throw err
  })
  return dbPromise
}

async function openMarkxDatabaseUncached(): Promise<IDBPDatabase<MarkxDB>> {
  const db = await openDB<MarkxDB>(DB_NAME, DB_VERSION, {
    upgrade(database, oldVersion) {
      if (oldVersion < 1) {
        database.createObjectStore("meta")
      }
      if (oldVersion < 2) {
        database.createObjectStore(IMAGES_STORE)
      }
      if (oldVersion < 3) {
        database.createObjectStore(SYNC_STORE)
      }
    },
    blocked() {
      console.warn("[markx storage] database upgrade is blocked by another tab")
    },
  })
  db.onversionchange = () => {
    db.close()
    dbPromise = null
  }
  return db
}

const GUEST_BACKUP_KEY = "markx:guest-state-backup"

/**
 * Synchronous last-chance copy of the guest state, written on page hide.
 * IndexedDB writes are async and can be cut off by unload; the next load
 * adopts this copy and moves it into IndexedDB.
 */
export function writeGuestBackup(state: MarkxState): void {
  try {
    localStorage.setItem(GUEST_BACKUP_KEY, JSON.stringify(state))
  } catch {
    // Storage full or disabled: IndexedDB save is still in flight.
  }
}

/** Reads the backup without removing it; see {@link clearGuestBackup}. */
export function readGuestBackup(): MarkxState | null {
  try {
    const raw = localStorage.getItem(GUEST_BACKUP_KEY)
    return raw ? (JSON.parse(raw) as MarkxState) : null
  } catch {
    return null
  }
}

/**
 * Drop the backup once IndexedDB holds the same state (or unconditionally
 * with no argument). A newer hide-time backup must survive an older save.
 */
export function clearGuestBackup(savedState?: MarkxState): void {
  try {
    const backup = localStorage.getItem(GUEST_BACKUP_KEY)
    // Runs after every save; serialize the board only when there is a backup.
    if (backup === null) return
    if (savedState === undefined || backup === JSON.stringify(savedState)) {
      localStorage.removeItem(GUEST_BACKUP_KEY)
    }
  } catch {
    // Storage disabled.
  }
}

/* ------------------------------------------------------------------ */
/* State load / save (guest + per-user)                                */
/* ------------------------------------------------------------------ */

/**
 * Load the guest (logged-out) workspace state. Seeds the demo state on
 * first run so the app is immediately useful without an account.
 */
export async function loadState(): Promise<MarkxState> {
  if (typeof indexedDB === "undefined") {
    return createDemoState()
  }
  const db = await openMarkxDatabase()
  const backup = readGuestBackup()
  if (backup) {
    const restored = normalizeStoredState(backup)
    await db.put("meta", restored, GUEST_STATE_KEY)
    // Only now is the backup's content safe in IndexedDB.
    clearGuestBackup()
    return restored
  }
  const existing = await db.get("meta", GUEST_STATE_KEY)
  if (existing) {
    return normalizeStoredState(existing)
  }
  const demo = createDemoState()
  await db.put("meta", demo, GUEST_STATE_KEY)
  return demo
}

/**
 * Save the guest workspace state (debounced by the store).
 */
export async function saveState(state: MarkxState): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.put("meta", state, GUEST_STATE_KEY)
  clearGuestBackup(state)
}

/**
 * Reset the guest workspace back to the demo seed.
 *
 * Called after a successful first-login bootstrap (guest import or cloud
 * load) and on explicit sign-out, so guest mode never reuses stale edits
 * that already belonged to an account session.
 */
export async function resetGuestState(): Promise<MarkxState> {
  const demo = createDemoState()
  // Guest edits are discarded on login; an unload copy must not return.
  clearGuestBackup()
  if (typeof indexedDB === "undefined") return demo
  const db = await openMarkxDatabase()
  await db.put("meta", demo, GUEST_STATE_KEY)
  return demo
}

/**
 * Load the per-user cached workspace state. Returns `null` if no cache
 * exists for this user yet (first login on this device).
 */
export async function loadUserState(
  userId: string
): Promise<MarkxState | null> {
  if (typeof indexedDB === "undefined") return null
  const db = await openMarkxDatabase()
  const existing = await db.get("meta", userStateKey(userId))
  if (!existing) return null
  return normalizeStoredState(existing)
}

/**
 * Save the per-user cached workspace state.
 */
export async function saveUserState(
  userId: string,
  state: MarkxState
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.put("meta", state, userStateKey(userId))
}

/**
 * Clear the per-user cache (used on sign-out so the next login starts
 * fresh from the cloud, and so a different user on this device doesn't
 * see stale data).
 *
 * Does NOT clear `guestImported` — that flag is durable and should
 * survive sign-out so a returning user never re-imports guest data.
 */
export async function clearUserCache(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.delete("meta", userStateKey(userId))
  await db.delete("sync", cloudVersionKey(userId))
  await db.delete("sync", pendingSnapshotKey(userId))
  await db.delete("sync", unsentEditsKey(userId))
  await db.delete("sync", pendingDeletedKey(userId))
  await db.delete("sync", legacyAssetQueueKey(userId))
  await db.delete("sync", assetQueueRange(userId))
  await db.delete("sync", keysWithPrefix(`${sharedEditsKey(userId)}:`))
  if (typeof BroadcastChannel !== "undefined") {
    const signOuts = new BroadcastChannel(SIGNED_OUT_CHANNEL)
    signOuts.postMessage(userId)
    signOuts.close()
  }
}

/* ------------------------------------------------------------------ */
/* Image blobs (shared store, keyed by imageId)                       */
/* ------------------------------------------------------------------ */

export async function saveImageBlob(id: string, blob: Blob): Promise<void> {
  await saveImageBlobs([{ id, blob }])
}

export async function saveImageBlobs(
  entries: ReadonlyArray<{ id: string; blob: Blob }>
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  const tx = db.transaction(IMAGES_STORE, "readwrite")
  await Promise.all([
    ...entries.map(({ id, blob }) => tx.store.put(blob, id)),
    tx.done,
  ])
}

export async function getImageBlob(id: string): Promise<Blob | undefined> {
  if (typeof indexedDB === "undefined") return undefined
  const db = await openMarkxDatabase()
  return db.get(IMAGES_STORE, id)
}

/**
 * Delete cached blobs nothing refers to. Blobs still waiting for upload are
 * kept for every account on this device: they may be the only copy. Reads
 * keys only, so a board full of originals costs nothing to sweep.
 */
export async function sweepOrphanImageBlobs(
  referencedIds: Set<string>
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  const tx = db.transaction([IMAGES_STORE, SYNC_STORE], "readwrite")
  const images = tx.objectStore(IMAGES_STORE)
  const [imageKeys, queueKeys] = await Promise.all([
    images.getAllKeys(),
    tx.objectStore(SYNC_STORE).getAllKeys(keysWithPrefix(ASSET_QUEUE_PREFIX)),
  ])
  const queuedIds = new Set(
    queueKeys.map((key) => key.slice(key.lastIndexOf(":") + 1))
  )
  await Promise.all([
    ...imageKeys
      .filter((id) => !referencedIds.has(id) && !queuedIds.has(id))
      .map((id) => images.delete(id)),
    tx.done,
  ])
}

export async function deleteImageBlobs(ids: string[]): Promise<void> {
  if (typeof indexedDB === "undefined" || ids.length === 0) return
  const db = await openMarkxDatabase()
  const tx = db.transaction(IMAGES_STORE, "readwrite")
  await Promise.all(ids.map((id) => tx.store.delete(id)))
  await tx.done
}

/* ------------------------------------------------------------------ */
/* Sync metadata (per-user)                                            */
/* ------------------------------------------------------------------ */

export async function getCloudVersion(userId: string): Promise<number> {
  if (typeof indexedDB === "undefined") return 0
  const db = await openMarkxDatabase()
  const v = await db.get("sync", cloudVersionKey(userId))
  return typeof v === "number" ? v : 0
}

export async function setCloudVersion(
  userId: string,
  version: number
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.put("sync", version, cloudVersionKey(userId))
}

export async function isGuestImported(userId: string): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false
  const db = await openMarkxDatabase()
  return (await db.get("sync", guestImportedKey(userId))) === "1"
}

export async function markGuestImported(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.put("sync", "1", guestImportedKey(userId))
}

/** The cloud state, and its version, that a pending snapshot was edited from. */
export type PendingBase = { state: MarkxState; version: number }

/** `base` is `null` when the edits were queued by an older app version. */
export type PendingEdits = { state: MarkxState; base: PendingBase | null }

/**
 * Read the edits waiting to be synced, or `null` if there are none. State and
 * base are one record: merging with the wrong base could delete items.
 */
export async function getPendingEdits(
  userId: string
): Promise<PendingEdits | null> {
  if (typeof indexedDB === "undefined") return null
  const db = await openMarkxDatabase()
  const tx = db.transaction("sync")
  const [edits, legacy] = await Promise.all([
    tx.store.get(unsentEditsKey(userId)),
    tx.store.get(pendingSnapshotKey(userId)),
  ])
  if (edits) return edits as PendingEdits
  return legacy ? { state: legacy as MarkxState, base: null } : null
}

/** Read only the pending state (or `null` if the queue is empty). */
export async function getPendingSnapshot(
  userId: string
): Promise<MarkxState | null> {
  return (await getPendingEdits(userId))?.state ?? null
}

/**
 * Overwrite the coalesced pending snapshot. Pass `null` to clear it
 * (after a successful sync).
 */
export async function setPendingSnapshot(
  userId: string,
  state: MarkxState | null,
  base: PendingBase | null = null
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  const tx = db.transaction("sync", "readwrite")
  await Promise.all([
    state === null
      ? tx.store.delete(unsentEditsKey(userId))
      : tx.store.put({ state, base }, unsentEditsKey(userId)),
    tx.store.delete(pendingSnapshotKey(userId)),
    tx.done,
  ])
}

/** Unsent edits of a shared board, and the board they were made on. */
export type SharedBoardEdits = {
  state: MarkxState
  baseState: MarkxState
  deletedImageIds: string[]
  /** When they were stored (ms). */
  savedAt: number
}

export type SharedBoardEditsStore = {
  /**
   * Edits that closed views of this board could not send, oldest first. They
   * stay stored until the next {@link set}, which must include them.
   */
  load: () => Promise<SharedBoardEdits[]>
  /** Replace the stored edits. `null` clears them. */
  set: (edits: SharedBoardEdits | null) => Promise<void>
  /** Let later views load what is still stored. */
  close: () => void
}

const SIGNED_OUT_CHANNEL = "markx:signed-out"

/**
 * Device storage for one open view of a shared board.
 *
 * Every view writes its own record and holds a lock with the same name until
 * it closes or its tab is gone. A record that can be locked therefore has no
 * view left to send it. Taking one from a live view would send its edits
 * twice, and the second time could undo something newer.
 */
export function sharedBoardEditsStore(
  userId: string,
  boardId: string
): SharedBoardEditsStore {
  if (typeof indexedDB === "undefined") {
    return { load: async () => [], set: async () => {}, close: () => {} }
  }

  const ownKey = sharedEditsKey(userId, boardId, nanoid())
  let loadedKeys: string[] = []
  let lastWrite: Promise<unknown> = Promise.resolve()
  let signedOut = false

  let releaseLocks = () => {}
  const closed = new Promise<void>((resolve) => {
    releaseLocks = resolve
  })
  /** False when another view has the lock, or when that cannot be known. */
  const lock = (key: string) =>
    new Promise<boolean>((resolve) => {
      // Missing in old browsers, which then never restore anything.
      const locks = navigator.locks as LockManager | undefined
      if (!locks) return resolve(false)
      locks
        .request(key, { ifAvailable: true }, (granted) => {
          resolve(granted !== null)
          return granted ? closed : undefined
        })
        .catch(() => resolve(false))
    })
  void lock(ownKey)

  const write = (edits: SharedBoardEdits | null) => {
    // Read now: a write from before the load does not include those edits.
    const replacedKeys = loadedKeys
    const written = (async () => {
      const db = await openMarkxDatabase()
      const tx = db.transaction(SYNC_STORE, "readwrite")
      await Promise.all([
        ...replacedKeys.map((key) => tx.store.delete(key)),
        edits && !signedOut
          ? tx.store.put(edits, ownKey)
          : tx.store.delete(ownKey),
        tx.done,
      ])
    })()
    lastWrite = written.catch(() => {})
    return written
  }

  // Signing out in any tab removes the records; do not bring this one back.
  const signOuts =
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel(SIGNED_OUT_CHANNEL)
  signOuts?.addEventListener("message", (event) => {
    if (event.data !== userId) return
    signedOut = true
    void write(null).catch(() => {})
  })

  return {
    async load() {
      const db = await openMarkxDatabase()
      const keys = await db.getAllKeys(
        SYNC_STORE,
        keysWithPrefix(`${sharedEditsKey(userId, boardId)}:`)
      )
      const locked = await Promise.all(
        keys.map(async (key) => key !== ownKey && (await lock(key)))
      )
      const leftBehind = keys.filter((_key, index) => locked[index])
      const tx = db.transaction(SYNC_STORE)
      const found = await Promise.all(
        leftBehind.map((key) => tx.store.get(key))
      )
      loadedKeys = leftBehind
      return (found as Array<SharedBoardEdits | undefined>)
        .filter((edits) => edits !== undefined)
        .sort((a, b) => a.savedAt - b.savedAt)
    },
    set: write,
    close() {
      // Not before the last write: another view could load sent edits.
      void lastWrite.then(() => {
        signOuts?.close()
        releaseLocks()
      })
    },
  }
}

/**
 * Accumulate deleted image IDs since the last sync. Returns the full
 * accumulated set so the caller can pass it with the next save.
 */
export async function addDeletedImageIds(
  userId: string,
  ids: string[]
): Promise<string[]> {
  if (typeof indexedDB === "undefined" || ids.length === 0) return []
  const db = await openMarkxDatabase()
  const existing = (await db.get("sync", pendingDeletedKey(userId))) ?? []
  const set = new Set(existing as string[])
  for (const id of ids) set.add(id)
  const merged = [...set]
  await db.put("sync", merged, pendingDeletedKey(userId))
  return merged
}

export async function getDeletedImageIds(userId: string): Promise<string[]> {
  if (typeof indexedDB === "undefined") return []
  const db = await openMarkxDatabase()
  return ((await db.get("sync", pendingDeletedKey(userId))) ?? []) as string[]
}

export async function clearDeletedImageIds(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.delete("sync", pendingDeletedKey(userId))
}

/** Mark images whose blobs are already stored locally for upload to R2. */
export async function enqueueAssets(
  userId: string,
  assets: readonly PendingAsset[]
): Promise<void> {
  if (typeof indexedDB === "undefined" || assets.length === 0) return
  const db = await openMarkxDatabase()
  const tx = db.transaction(SYNC_STORE, "readwrite")
  await Promise.all([
    ...assets.map((asset) =>
      tx.store.put(asset, assetQueueKey(userId, asset.imageId))
    ),
    tx.done,
  ])
}

export async function getAssetQueue(userId: string): Promise<PendingAsset[]> {
  if (typeof indexedDB === "undefined") return []
  const db = await openMarkxDatabase()
  await splitLegacyAssetQueue(db, userId)
  return (await db.getAll(
    SYNC_STORE,
    assetQueueRange(userId)
  )) as PendingAsset[]
}

async function splitLegacyAssetQueue(
  db: IDBPDatabase<MarkxDB>,
  userId: string
): Promise<void> {
  const key = legacyAssetQueueKey(userId)
  const legacy = (await db.get(SYNC_STORE, key)) as
    LegacyPendingAsset[] | undefined
  if (!legacy) return
  const tx = db.transaction([IMAGES_STORE, SYNC_STORE], "readwrite")
  const images = tx.objectStore(IMAGES_STORE)
  const sync = tx.objectStore(SYNC_STORE)
  await Promise.all([
    ...legacy.flatMap(({ imageId, mime, dataUrl }) => [
      images.put(dataUrlToBlob(dataUrl), imageId),
      sync.put({ imageId, mime }, assetQueueKey(userId, imageId)),
    ]),
    sync.delete(key),
    tx.done,
  ])
}

/** Restart the age of queued uploads whose image was just removed. */
export async function touchQueuedAssets(
  userId: string,
  imageIds: readonly string[]
): Promise<void> {
  if (typeof indexedDB === "undefined" || imageIds.length === 0) return
  const db = await openMarkxDatabase()
  const tx = db.transaction(SYNC_STORE, "readwrite")
  await Promise.all([
    ...imageIds.map(async (id) => {
      const key = assetQueueKey(userId, id)
      const asset = (await tx.store.get(key)) as PendingAsset | undefined
      if (asset) await tx.store.put({ ...asset, queuedAt: Date.now() }, key)
    }),
    tx.done,
  ])
}

/**
 * Drop queued uploads last touched before `before`, except `keptIds`. Checks
 * and deletes in one transaction, so an entry another tab renews survives.
 */
export async function dropQueuedAssetsBefore(
  userId: string,
  before: number,
  keptIds: ReadonlySet<string>
): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  const tx = db.transaction(SYNC_STORE, "readwrite")
  const queue = (await tx.store.getAll(
    assetQueueRange(userId)
  )) as PendingAsset[]
  await Promise.all([
    ...queue
      .filter(
        ({ imageId, queuedAt }) =>
          queuedAt !== undefined && queuedAt < before && !keptIds.has(imageId)
      )
      .map(({ imageId }) => tx.store.delete(assetQueueKey(userId, imageId))),
    tx.done,
  ])
}

export async function removeAssetsFromQueue(
  userId: string,
  uploadedImageIds: readonly string[]
): Promise<void> {
  if (typeof indexedDB === "undefined" || uploadedImageIds.length === 0) return
  const db = await openMarkxDatabase()
  const tx = db.transaction(SYNC_STORE, "readwrite")
  await Promise.all([
    ...uploadedImageIds.map((id) => tx.store.delete(assetQueueKey(userId, id))),
    tx.done,
  ])
}

/**
 * Last authenticated user id on this device. Used to paint the per-user
 * cache immediately on revisit, in parallel with session restore.
 */
export async function getLastUserId(): Promise<string | null> {
  if (typeof indexedDB === "undefined") return null
  const db = await openMarkxDatabase()
  const v = await db.get("sync", LAST_USER_ID_KEY)
  return typeof v === "string" && v.length > 0 ? v : null
}

export async function setLastUserId(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.put("sync", userId, LAST_USER_ID_KEY)
}

export async function clearLastUserId(): Promise<void> {
  if (typeof indexedDB === "undefined") return
  const db = await openMarkxDatabase()
  await db.delete("sync", LAST_USER_ID_KEY)
}

/* ------------------------------------------------------------------ */
/* Helpers + legacy exports                                           */
/* ------------------------------------------------------------------ */

export type MarkxStorage = {
  load: () => Promise<MarkxState>
  save: (state: MarkxState) => Promise<void>
  /** Synchronous backup for page unload (optional). */
  saveBackup?: (state: MarkxState) => void
}

export const localMarkxStorage: MarkxStorage = {
  load: loadState,
  save: saveState,
  saveBackup: writeGuestBackup,
}
