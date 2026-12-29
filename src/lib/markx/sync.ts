import type { SaveResult, WorkspaceSnapshot } from "@/lib/server/workspace"
import { startActivePoll } from "@/lib/active-poll"
import { reportSyncFailure } from "@/lib/analytics"
import { mapWithConcurrency } from "@/lib/concurrency"
import { imageAssetIds } from "@/lib/markx/board-items"
import {
  ASSET_RETENTION_MS,
  MAX_IMAGE_BYTES,
  STORAGE_LIMIT_BYTES,
  STORAGE_WARNING_BYTES,
} from "@/lib/markx/image-limits"
import {
  filterDeletedImageIdsForState,
  mergeWorkspaceStates,
  threeWayMergeWorkspaceStates,
} from "@/lib/markx/merge-workspace"
import { cloneState, createEmptyState } from "@/lib/markx/state"
import {
  addDeletedImageIds,
  clearDeletedImageIds,
  clearUserCache,
  getAssetQueue,
  getCloudVersion,
  getDeletedImageIds,
  getImageBlob,
  getPendingEdits,
  getPendingSnapshot,
  dropQueuedAssetsBefore,
  enqueueAssets,
  isGuestImported,
  loadState,
  loadUserState,
  markGuestImported,
  removeAssetsFromQueue,
  resetGuestState,
  saveImageBlob,
  saveImageBlobs,
  saveUserState,
  setCloudVersion,
  setPendingSnapshot,
  touchQueuedAssets,
} from "@/lib/markx/storage"
import type {
  PendingAsset,
  PendingBase,
  PendingEdits,
} from "@/lib/markx/storage"
import {
  SYNC_RETRY_DEBOUNCE_MS,
  SYNC_STATE_DEBOUNCE_MS,
  SYNC_VERSION_POLL_MS,
  UPLOAD_RETRY_BASE_MS,
} from "@/lib/markx/sync-timings"
import type { MarkxState } from "@/lib/markx/types"

/** Previews are small; originals can be 20 MB each. */
const PREVIEW_UPLOAD_CONCURRENCY = 6
const ORIGINAL_UPLOAD_CONCURRENCY = 2
/** Then wait for the next save, reconnect, or visit. */
const MAX_UPLOAD_RETRIES = 6

/**
 * Sync status shown in the header.
 *
 * - `idle`     — guest mode, no cloud sync.
 * - `saved`    — all changes persisted to cloud; nothing pending.
 * - `saving`   — a save is in flight.
 * - `offline`  — navigator is offline; changes are queued locally.
 * - `conflict` — legacy status kept for store API compat (LWW no longer sets it).
 */
export type SyncStatus =
  "idle" | "saved" | "saving" | "offline" | "conflict" | "error"

export type ConflictData = {
  cloudVersion: number
  cloudState: MarkxState
  cloudUpdatedAt: string
}

type SyncListener = (
  status: SyncStatus,
  conflict?: ConflictData,
  /** When set, the store should adopt this as the authoritative workspace. */
  authoritativeState?: MarkxState
) => void

export type WorkspaceSyncDependency = {
  load: () => Promise<WorkspaceSnapshot | null>
  /** Cheap poll: workspace version only, or null if no row. */
  getVersion: () => Promise<number | null>
  save: (input: {
    state: MarkxState
    baseVersion: number
    deletedImageIds: string[]
  }) => Promise<SaveResult>
  importGuest: (state: MarkxState) => Promise<SaveResult>
  overwrite: (input: {
    state: MarkxState
    deletedImageIds: string[]
  }) => Promise<SaveResult>
}

export type UploadResult = {
  ok: boolean
  reason?: string
  /** What the account stores now. */
  usedBytes?: number
}

export type AssetSyncDependency = {
  upload: (input: {
    imageId: string
    mime: string
    blob: Blob
  }) => Promise<UploadResult>
  /** Tell the user that there is little room left, or none. */
  reportStorage: (state: "almost_full" | "full") => void
  /** `undefined` when the asset does not exist or is not the caller's. */
  fetch: (imageId: string) => Promise<Blob | undefined>
}

export type SyncStorageDependency = {
  loadGuestState: () => Promise<MarkxState>
  resetGuestState: () => Promise<MarkxState>
  loadUserState: (userId: string) => Promise<MarkxState | null>
  saveUserState: (userId: string, state: MarkxState) => Promise<void>
  clearUserCache: (userId: string) => Promise<void>
  getCloudVersion: (userId: string) => Promise<number>
  setCloudVersion: (userId: string, version: number) => Promise<void>
  isGuestImported: (userId: string) => Promise<boolean>
  markGuestImported: (userId: string) => Promise<void>
  getPendingSnapshot: (userId: string) => Promise<MarkxState | null>
  getPendingEdits: (userId: string) => Promise<PendingEdits | null>
  setPendingSnapshot: (
    userId: string,
    state: MarkxState | null,
    base?: PendingBase | null
  ) => Promise<void>
  addDeletedImageIds: (userId: string, ids: string[]) => Promise<string[]>
  getDeletedImageIds: (userId: string) => Promise<string[]>
  clearDeletedImageIds: (userId: string) => Promise<void>
  getAssetQueue: (userId: string) => Promise<PendingAsset[]>
  enqueueAssets: (
    userId: string,
    assets: readonly PendingAsset[]
  ) => Promise<void>
  touchQueuedAssets: (
    userId: string,
    imageIds: readonly string[]
  ) => Promise<void>
  dropQueuedAssetsBefore: (
    userId: string,
    before: number,
    keptIds: ReadonlySet<string>
  ) => Promise<void>
  removeAssetsFromQueue: (
    userId: string,
    uploadedImageIds: readonly string[]
  ) => Promise<void>
  saveImageBlob: (id: string, blob: Blob) => Promise<void>
  saveImageBlobs: (
    entries: ReadonlyArray<{ id: string; blob: Blob }>
  ) => Promise<void>
  getImageBlob: (id: string) => Promise<Blob | undefined>
}

export type SyncEngineDependencies = {
  workspace: WorkspaceSyncDependency
  assets: AssetSyncDependency
  storage: SyncStorageDependency
}

const defaultSyncEngineDependencies: SyncEngineDependencies = {
  workspace: {
    async load() {
      const { loadWorkspace } = await import("@/lib/server/workspace")
      return loadWorkspace()
    },
    async getVersion() {
      const { getWorkspaceVersion } = await import("@/lib/server/workspace")
      return getWorkspaceVersion()
    },
    async save(input) {
      const { saveWorkspace } = await import("@/lib/server/workspace")
      return saveWorkspace({ data: input })
    },
    async importGuest(state) {
      const { importGuestWorkspace } = await import("@/lib/server/workspace")
      return importGuestWorkspace({ data: { state } })
    },
    async overwrite(input) {
      const { overwriteWorkspace } = await import("@/lib/server/workspace")
      return overwriteWorkspace({ data: input })
    },
  },
  assets: {
    async upload({ imageId, mime, blob }) {
      if (mime.startsWith("video/") && blob.size > MAX_IMAGE_BYTES) {
        const { uploadLargeVideo } = await import("@/lib/markx/video-upload")
        return uploadLargeVideo({ imageId, mime, blob })
      }
      const { uploadImageAsset } = await import("@/lib/server/assets")
      // Multipart carries the raw bytes: no base64 inflation, no JSON parse.
      const data = new FormData()
      data.set("imageId", imageId)
      data.set("file", new File([blob], imageId, { type: mime }))
      return uploadImageAsset({ data })
    },
    reportStorage(state) {
      const limit = `${STORAGE_LIMIT_BYTES / 1e9} GB`
      void import("sonner").then(({ toast }) => {
        // One notice, however many files are waiting.
        const options = { id: "storage", duration: 10_000 }
        if (state === "full") {
          toast.error("Your storage is full", {
            ...options,
            description: `You reached the ${limit} limit. New images and videos stay on this device only. Delete some to make room.`,
          })
        } else {
          toast.warning("Your storage is almost full", {
            ...options,
            description: `You used more than 90% of ${limit}. Delete images or videos you no longer need.`,
          })
        }
      })
    },
    async fetch(imageId) {
      const { fetchImageAsset } = await import("@/lib/server/assets")
      const response = await fetchImageAsset({ data: { imageId } })
      return response.ok ? response.blob() : undefined
    },
  },
  storage: {
    loadGuestState: loadState,
    resetGuestState,
    loadUserState,
    saveUserState,
    clearUserCache,
    getCloudVersion,
    setCloudVersion,
    isGuestImported,
    markGuestImported,
    getPendingEdits,
    getPendingSnapshot,
    setPendingSnapshot,
    addDeletedImageIds,
    getDeletedImageIds,
    clearDeletedImageIds,
    getAssetQueue,
    enqueueAssets,
    touchQueuedAssets,
    dropQueuedAssetsBefore,
    removeAssetsFromQueue,
    saveImageBlob,
    saveImageBlobs,
    getImageBlob,
  },
}

/** Other writers can win a few times in a row before the save gives up. */
const MAX_MERGE_ATTEMPTS = 5
/** Uploads wait this long after the server had no room, or for a delete. */
const STORAGE_FULL_PAUSE_MS = 10 * 60 * 1000

function isTypingText(): boolean {
  if (typeof document === "undefined") return false
  return Boolean(
    document.activeElement?.closest(
      'input, textarea, [contenteditable]:not([contenteditable="false"])'
    )
  )
}

/**
 * SyncEngine orchestrates local ↔ cloud sync for one logged-in user.
 * It is created on login and destroyed on sign-out.
 *
 * Personal sync uses optimistic versioning. On conflict the engine
 * 3-way-merges against the last adopted snapshot (keeps concurrent
 * additions such as an extension bookmark, honors local and remote
 * deletes) and writes the result. No conflict dialog, and no reload
 * needed: newer cloud copies are adopted as they are noticed.
 *
 * Responsibilities:
 *  1. Hydrate from the per-user IndexedDB cache for instant revisit paint.
 *  2. Full-load from the cloud on bootstrap / first load (always adopt).
 *  3. Debounce local edits and push coalesced snapshots; 3-way merge
 *     then overwrite on optimistic-version conflict.
 *  4. Queue writes when offline and flush them on reconnect.
 *  5. Check the version when the app opens, returns, or reconnects, and now
 *     and then while in use. A newer cloud copy is adopted without asking.
 *  6. Upload queued image assets to R2.
 */
export class SyncEngine {
  private userId: string
  private cloudVersion = 0
  private currentState: MarkxState | null = null
  /** Last snapshot known to be in the cloud (or the cache at hydrate). */
  private lastAdoptedState: MarkxState | null = null
  private status: SyncStatus = "saving"
  private conflict: ConflictData | undefined
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private stopRefresh: (() => void) | null = null
  private isSyncing = false
  /** The save in flight, so sign-out can wait for it. */
  private activeSync: Promise<void> | null = null
  private remainingUploads: Promise<void> | null = null
  private uploadRetryTimer: ReturnType<typeof setTimeout> | null = null
  private storageFullAt = 0
  /** Warn again only after the account was below the threshold. */
  private warnedAlmostFull = false
  private uploadRetries = 0
  private online = true
  private listeners = new Set<SyncListener>()
  private destroyed = false
  /** True when IndexedDB already had a per-user snapshot for this user. */
  private hadCachedState = false
  /**
   * True after the user edits locally until a clean save/reload adopts cloud.
   * Kept for reload/save bookkeeping (LWW no longer branches on it).
   */
  private localEditsSinceLoad = false
  /**
   * Bumped only by {@link onStateChange} so an in-flight save can detect
   * mid-save user edits.
   */
  private editGeneration = 0
  private pulling: Promise<void> | null = null
  /** Set while a newer cloud copy waits for the user to stop typing. */
  private stopWaitingToPull: (() => void) | null = null
  private dependencies: SyncEngineDependencies

  private constructor(userId: string, dependencies: SyncEngineDependencies) {
    this.userId = userId
    this.dependencies = dependencies
    this.online = typeof navigator !== "undefined" ? navigator.onLine : true
  }

  /**
   * Create and fully initialize a SyncEngine (blocking).
   *
   * Used on explicit login (`onLoginSuccess`) where waiting for cloud is
   * expected. Returning visits should use {@link createFromCache} +
   * {@link refreshFromCloud} instead so the UI can paint from IndexedDB
   * immediately.
   *
   * Guest board edits are discarded: login always loads the cloud workspace
   * (or an empty cloud board) and resets the guest store.
   */
  static async create(
    userId: string,
    dependencies: SyncEngineDependencies = defaultSyncEngineDependencies
  ): Promise<SyncEngine> {
    const engine = new SyncEngine(userId, dependencies)
    await engine.initFromCache()
    await engine.resendUnsentEdits()
    // Still unsent: keep them on screen instead of replacing them.
    if (!engine.localEditsSinceLoad) await engine.refreshFromCloud()
    return engine
  }

  /**
   * Create a SyncEngine hydrated only from the per-user IndexedDB cache.
   * Does not touch the network — call {@link refreshFromCloud} afterwards
   * (typically in the background after the UI has painted).
   */
  static async createFromCache(
    userId: string,
    dependencies: SyncEngineDependencies = defaultSyncEngineDependencies
  ): Promise<SyncEngine> {
    const engine = new SyncEngine(userId, dependencies)
    await engine.initFromCache()
    return engine
  }

  /**
   * Whether this engine had a per-user IndexedDB snapshot at create time.
   * Used by the provider to decide whether it can paint immediately or
   * must wait on the first cloud load.
   */
  hasCachedState(): boolean {
    return this.hadCachedState
  }

  getUserId(): string {
    return this.userId
  }

  private async initFromCache(): Promise<void> {
    this.cloudVersion = await this.dependencies.storage.getCloudVersion(
      this.userId
    )
    const cached = await this.dependencies.storage.loadUserState(this.userId)
    if (cached) {
      this.hadCachedState = true
      this.currentState = cached
      this.lastAdoptedState = cloneState(cached)
      console.info("[markx sync] hydrated from per-user cache")
    } else {
      this.hadCachedState = false
      this.currentState = createEmptyState()
      console.info(
        "[markx sync] no per-user cache — using empty onboarded state"
      )
    }
    await this.restoreUnsentEdits(cached)
    // "saving" while a background cloud refresh may still be in flight.
    this.setStatus(this.online ? "saving" : "offline")
    this.attachOnlineListeners()
    this.startRealtimeRefresh()
  }

  /**
   * Pick up edits that a previous page could not save, with the cloud state
   * they were based on. They are sent by {@link resendUnsentEdits}.
   */
  private async restoreUnsentEdits(cached: MarkxState | null): Promise<void> {
    const { storage } = this.dependencies
    const edits = await storage.getPendingEdits(this.userId)
    if (!edits) return
    const { state: pending, base } = edits
    if (base) {
      this.cloudVersion = base.version
      this.lastAdoptedState = base.state
    } else {
      // Queued by an older app version, which could also leave an outdated
      // snapshot behind. It is only current if it still matches the cache.
      if (JSON.stringify(pending) !== JSON.stringify(cached)) {
        await storage.setPendingSnapshot(this.userId, null)
        return
      }
      this.lastAdoptedState = null
    }
    this.hadCachedState = true
    this.currentState = pending
    this.localEditsSinceLoad = true
    console.info("[markx sync] restored unsent edits")
  }

  /** Send edits restored from a previous page. Needs a confirmed session. */
  async resendUnsentEdits(): Promise<void> {
    if (this.localEditsSinceLoad && this.online) await this.sync()
  }

  /** Keep a snapshot, and what it was edited from, until the cloud has it. */
  private queuePending(state: MarkxState | null): Promise<void> {
    return this.dependencies.storage.setPendingSnapshot(
      this.userId,
      state,
      this.lastAdoptedState && {
        state: this.lastAdoptedState,
        version: this.cloudVersion,
      }
    )
  }

  /**
   * Mark first-login bootstrap complete and reset the guest store to demo.
   * No-ops when the flag is already set.
   */
  private async finalizeFirstLoginBootstrap(): Promise<void> {
    if (await this.dependencies.storage.isGuestImported(this.userId)) return
    await this.dependencies.storage.markGuestImported(this.userId)
    await this.dependencies.storage.resetGuestState()
  }

  /** Edits here are not in the cloud yet, or are on their way. */
  private isDirty(): boolean {
    return this.localEditsSinceLoad || this.isSyncing
  }

  private isDestroyed(): boolean {
    return this.destroyed
  }

  /**
   * Bring in what another device, the extension, or an AI app saved. Only
   * the version is fetched when nothing changed.
   *
   * With unsaved edits here nothing is loaded: saving them runs into the
   * newer version and merges both sides (see {@link runSync}).
   */
  pullRemoteChanges(): Promise<void> {
    this.pulling ??= this.runPull()
      .catch((err: unknown) => {
        console.error("[markx sync] could not check for remote changes", err)
      })
      .finally(() => {
        this.pulling = null
      })
    return this.pulling
  }

  private async runPull(): Promise<void> {
    if (this.destroyed || !this.online || this.cloudVersion <= 0) return
    const remote = await this.dependencies.workspace.getVersion()
    if (this.isDestroyed() || remote === null) return
    if (remote <= this.cloudVersion) return
    if (isTypingText()) return this.pullAfterTyping()
    await this.adoptNewerCloudIfClean(() => {
      if (!isTypingText()) return true
      this.pullAfterTyping()
      return false
    })
  }

  /**
   * An open note editor does not follow the store, so text arriving under it
   * would be overwritten by the next keystroke. Wait until it closes.
   */
  private pullAfterTyping(): void {
    if (this.stopWaitingToPull) return
    const handleFocusOut = () => {
      this.stopWaitingToPull?.()
      // After the editor has committed its text and focus has settled.
      setTimeout(() => void this.pullRemoteChanges(), 0)
    }
    document.addEventListener("focusout", handleFocusOut)
    this.stopWaitingToPull = () => {
      document.removeEventListener("focusout", handleFocusOut)
      this.stopWaitingToPull = null
    }
  }

  /**
   * Always full-load the workspace from the cloud and adopt it.
   * Used by {@link SyncEngine.create} bootstrap and first load.
   */
  async refreshFromCloud(): Promise<MarkxState | null> {
    if (this.isDestroyed()) return null

    try {
      console.info("[markx sync] loading workspace from cloud")
      const snapshot = await this.dependencies.workspace.load()
      if (this.isDestroyed()) return null
      console.info(
        "[markx sync] loadWorkspace returned",
        snapshot ? `version=${snapshot.version}` : "null"
      )

      if (!snapshot) {
        this.setStatus(this.online ? "saved" : "offline")
        return null
      }

      // A save finished while this was loading, so the board here is newer.
      if (snapshot.version < this.cloudVersion) return this.currentState

      return await this.adoptCloudSnapshot(snapshot)
    } catch (err) {
      console.error("[markx sync] loadWorkspace failed, keeping cache", err)
      if (this.isDestroyed()) return null
      reportSyncFailure("load", err)
      this.setStatus(this.online ? "saved" : "offline")
      return null
    }
  }

  /**
   * Load a newer cloud version without asking, but only while this tab has no
   * unsaved edits to lose. Used when a link points at something the cached
   * workspace does not have yet. Returns false when unsaved edits prevented
   * the check; rejects when the cloud could not be reached. `mayAdopt` gets a
   * last say once the cloud copy has arrived.
   */
  async adoptNewerCloudIfClean(
    mayAdopt: () => boolean = () => true
  ): Promise<boolean> {
    const pending = await this.dependencies.storage.getPendingSnapshot(
      this.userId
    )
    if (pending || this.isDirty()) return false
    const generation = this.editGeneration
    const snapshot = await this.dependencies.workspace.load()
    if (this.isDestroyed()) return false
    // The user may have edited while the request was in flight.
    if (this.isDirty() || this.editGeneration !== generation) return false
    if (snapshot && snapshot.version > this.cloudVersion && mayAdopt()) {
      await this.adoptCloudSnapshot(snapshot)
    }
    return true
  }

  private async adoptCloudSnapshot(
    snapshot: WorkspaceSnapshot
  ): Promise<MarkxState> {
    // Hand over the board before anything is awaited: an edit made in between
    // would still be based on the old one.
    // A first load on a new device can also find edits made while it ran.
    const board =
      this.localEditsSinceLoad && this.currentState
        ? this.mergeWithCloud(this.currentState, snapshot.state)
        : snapshot.state
    this.cloudVersion = snapshot.version
    this.currentState = board
    this.lastAdoptedState = cloneState(snapshot.state)
    this.setStatus("saved", board)
    // A save on its way is based on an older version, so it merges and sends
    // this board itself.
    if (this.localEditsSinceLoad && !this.isSyncing) this.scheduleFlush()

    const { storage } = this.dependencies
    await storage.setCloudVersion(this.userId, snapshot.version)
    await storage.saveUserState(this.userId, this.currentState)
    await this.finalizeFirstLoginBootstrap()
    // The cloud copy replaced the local one, so nothing older is waiting.
    if (!this.isDirty()) await storage.setPendingSnapshot(this.userId, null)
    // Resume uploads a closed tab left behind.
    void this.uploadRemainingAssets()
    void this.dropAbandonedAssets().catch((err: unknown) => {
      console.error("[markx sync] upload queue cleanup failed", err)
    })
    return this.currentState
  }

  /** Without a known common copy, keep everything from both sides. */
  private mergeWithCloud(local: MarkxState, cloud: MarkxState): MarkxState {
    return this.lastAdoptedState
      ? threeWayMergeWorkspaceStates(this.lastAdoptedState, local, cloud)
      : mergeWorkspaceStates(local, cloud)
  }

  /**
   * Called by the store whenever local state changes. Debounces and
   * coalesces writes into a single sync.
   */
  onStateChange(state: MarkxState, deletedImageIds: string[] = []): void {
    if (this.destroyed) return
    this.currentState = state
    this.localEditsSinceLoad = true
    this.editGeneration += 1

    // Always cache locally for instant load + offline.
    void this.dependencies.storage.saveUserState(this.userId, state)

    // Accumulate deleted image IDs for the next sync.
    if (deletedImageIds.length > 0) {
      void this.dependencies.storage.addDeletedImageIds(
        this.userId,
        deletedImageIds
      )
      void this.dependencies.storage.touchQueuedAssets(
        this.userId,
        deletedImageIds
      )
    }

    if (!this.online) {
      void this.queuePending(state)
      this.setStatus("offline")
      return
    }

    // Debounce the cloud write.
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.sync()
    }, SYNC_STATE_DEBOUNCE_MS)
  }

  /**
   * Push the current state to the cloud. When the cloud has moved on, merge
   * both sides and save again. Never sets status `conflict`.
   */
  private async sync(): Promise<void> {
    if (this.isSyncing || this.destroyed) return
    // This save sends everything so far, so other planned saves are not needed.
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.debounceTimer = null
    this.flushTimer = null
    this.activeSync = this.runSync()
    await this.activeSync
  }

  private async runSync(): Promise<void> {
    if (!this.currentState) return
    this.isSyncing = true
    this.setStatus("saving")
    // The page may close before the save finishes. Not awaited here, so it
    // cannot delay a save sent while the page is closing.
    const queued = this.queuePending(this.currentState).catch(
      (err: unknown) => {
        console.error("[markx sync] could not queue unsent edits", err)
      }
    )

    try {
      // Previews go first, so other devices can render what this save adds.
      await this.uploadQueuedAssets(
        (asset) => !asset.deferred,
        PREVIEW_UPLOAD_CONCURRENCY
      )

      let sentState = this.currentState
      let generationAtStart = this.editGeneration
      const deletedImageIds =
        await this.dependencies.storage.getDeletedImageIds(this.userId)

      // The server saves to whoever is signed in now, which may be another
      // account by this point. The edits stay queued for this user.
      if (this.isDestroyed()) return

      let result = await this.dependencies.workspace.save({
        state: sentState,
        baseVersion: this.cloudVersion,
        deletedImageIds,
      })

      // 3-way merge on conflict so an open tab does not wipe additions
      // made elsewhere (chrome extension, another device).
      // Each try is based on the version it merged with, so a third writer
      // cannot be overwritten either.
      let merged: MarkxState | undefined
      for (
        let attempt = 0;
        !result.ok &&
        result.reason === "conflict" &&
        attempt < MAX_MERGE_ATTEMPTS;
        attempt += 1
      ) {
        if (this.isDestroyed()) return
        // Includes edits made while the last try was on its way.
        sentState = this.currentState
        generationAtStart = this.editGeneration
        merged = this.mergeWithCloud(sentState, result.cloudState)
        result = await this.dependencies.workspace.save({
          state: merged,
          baseVersion: result.cloudVersion,
          deletedImageIds: filterDeletedImageIdsForState(
            deletedImageIds,
            merged
          ),
        })
      }

      await queued
      if (result.ok) {
        this.cloudVersion = result.version
        this.lastAdoptedState = cloneState(merged ?? sentState)
        if (merged) {
          // Put edits made during the save on top of the merged board, and
          // hand it over before anything is awaited (see adoptCloudSnapshot).
          this.currentState = threeWayMergeWorkspaceStates(
            sentState,
            this.currentState,
            merged
          )
          this.emitStatus(this.currentState)
          await this.dependencies.storage.saveUserState(
            this.userId,
            this.currentState
          )
        }
        await this.applySuccessfulSave(
          result,
          generationAtStart,
          deletedImageIds
        )
        void this.uploadRemainingAssets()
      } else {
        // Generic error — keep the pending snapshot and mark as error
        // so the UI shows a retry indicator instead of "saved".
        await this.queuePending(this.currentState)
        this.setStatus("error")
        reportSyncFailure("save")
      }
    } catch (err) {
      reportSyncFailure("save", err)
      // Network error — queue and mark offline.
      await this.queuePending(this.currentState)
      this.setStatus("offline")
    } finally {
      this.isSyncing = false
    }
  }

  private async applySuccessfulSave(
    result: Extract<SaveResult, { ok: true }>,
    generationAtStart: number,
    deletedImageIds: string[]
  ): Promise<void> {
    await this.dependencies.storage.setCloudVersion(this.userId, result.version)
    await this.retireDeletedImageIds(deletedImageIds)
    // Deleting files made room, so try the waiting ones again.
    if (deletedImageIds.length > 0) {
      this.storageFullAt = 0
      this.warnedAlmostFull = false
    }

    if (this.editGeneration === generationAtStart) {
      await this.dependencies.storage.setPendingSnapshot(this.userId, null)
      this.localEditsSinceLoad = false
      this.setStatus("saved")
    } else {
      // Mid-save edits: keep local state, re-queue, and flush again.
      await this.queuePending(this.currentState)
      this.localEditsSinceLoad = true
      this.setStatus("saved")
      this.scheduleFlush()
    }
  }

  /**
   * Drop only the deleted-image ids that this save attempted to flush so
   * mid-save deletions stay queued.
   */
  private async retireDeletedImageIds(sentIds: string[]): Promise<void> {
    if (sentIds.length === 0) return
    const current = await this.dependencies.storage.getDeletedImageIds(
      this.userId
    )
    const sent = new Set(sentIds)
    const remaining = current.filter((id) => !sent.has(id))
    await this.dependencies.storage.clearDeletedImageIds(this.userId)
    if (remaining.length > 0) {
      await this.dependencies.storage.addDeletedImageIds(this.userId, remaining)
    }
  }

  /**
   * Upload queued assets and drop the confirmed ones from the queue; failed
   * uploads stay for the next sync. Assets the board no longer refers to are
   * skipped but kept, because an undo can still bring the image back.
   */
  private async uploadQueuedAssets(
    accepts: (asset: PendingAsset) => boolean,
    concurrency: number
  ): Promise<number> {
    const { storage, assets } = this.dependencies
    const queue = (await this.getReferencedAssetQueue()).filter(accepts)
    if (queue.length === 0) return 0

    const settled = await mapWithConcurrency(
      queue,
      concurrency,
      async ({ imageId, mime }) => {
        if (this.destroyed || this.isStorageFull()) return false
        try {
          const blob = await storage.getImageBlob(imageId)
          const result: UploadResult = blob
            ? await assets.upload({ imageId, mime, blob })
            : { ok: true }
          if (!result.ok && result.reason === "storage_full") {
            this.storageFullAt = Date.now()
            assets.reportStorage("full")
          }
          const isAlmostFull = (result.usedBytes ?? 0) >= STORAGE_WARNING_BYTES
          // Both use the same notice, and "full" matters more.
          if (isAlmostFull && !this.warnedAlmostFull && !this.isStorageFull()) {
            assets.reportStorage("almost_full")
          }
          if (result.usedBytes !== undefined) {
            this.warnedAlmostFull = isAlmostFull
          }
          const done = result.ok
          if (done) await storage.removeAssetsFromQueue(this.userId, [imageId])
          return done
        } catch {
          return false
        }
      }
    )
    return settled.filter(Boolean).length
  }

  /** Every try sends the whole file, so do not repeat it on each edit. */
  private isStorageFull(): boolean {
    return Date.now() - this.storageFullAt < STORAGE_FULL_PAUSE_MS
  }

  private async getReferencedAssetQueue(): Promise<PendingAsset[]> {
    const queue = await this.dependencies.storage.getAssetQueue(this.userId)
    const referenced = new Set(this.currentState?.images.flatMap(imageAssetIds))
    return queue.filter((asset) => referenced.has(asset.imageId))
  }

  /**
   * Upload originals in the background, outside {@link sync}, so a batch of
   * large files never holds up saving the board. Single-flight; repeats
   * while it makes progress to pick up images added meanwhile, then backs
   * off and retries whatever failed.
   */
  private uploadRemainingAssets(): Promise<void> {
    this.uploadRetries = 0
    return this.runRemainingUploads()
  }

  private runRemainingUploads(): Promise<void> {
    if (this.uploadRetryTimer) clearTimeout(this.uploadRetryTimer)
    this.uploadRetryTimer = null
    this.remainingUploads ??= (async () => {
      try {
        while (
          this.online &&
          !this.destroyed &&
          (await this.uploadQueuedAssets(
            () => true,
            ORIGINAL_UPLOAD_CONCURRENCY
          )) > 0
        ) {
          this.uploadRetries = 0
        }
        if (
          !this.isStorageFull() &&
          (await this.getReferencedAssetQueue()).length > 0
        ) {
          this.scheduleUploadRetry()
        }
      } catch (err) {
        console.error("[markx sync] original upload failed", err)
        reportSyncFailure("upload", err)
      } finally {
        this.remainingUploads = null
      }
    })()
    return this.remainingUploads
  }

  private scheduleUploadRetry(): void {
    if (this.destroyed || !this.online) return
    if (this.uploadRetries >= MAX_UPLOAD_RETRIES) {
      reportSyncFailure("upload")
      return
    }
    const delay = UPLOAD_RETRY_BASE_MS * 2 ** this.uploadRetries
    this.uploadRetries += 1
    this.uploadRetryTimer = setTimeout(() => {
      this.uploadRetryTimer = null
      void this.runRemainingUploads()
    }, delay)
  }

  /**
   * Forget old uploads whose image left the board, so the next orphan sweep
   * can free their blobs. The age limit protects images another open tab has
   * added but not saved yet, or can still bring back with undo.
   */
  private async dropAbandonedAssets(): Promise<void> {
    const { storage } = this.dependencies
    const pending = await storage.getPendingSnapshot(this.userId)
    const kept = new Set(
      [this.currentState, pending].flatMap(
        (state) => state?.images.flatMap(imageAssetIds) ?? []
      )
    )
    await storage.dropQueuedAssetsBefore(
      this.userId,
      Date.now() - ASSET_RETENTION_MS,
      kept
    )
  }

  /**
   * Upload images again that undo brought back after the cloud may have
   * purged them. Skips any this device no longer holds.
   */
  async reuploadAssets(assetIds: readonly string[]): Promise<void> {
    const { storage } = this.dependencies
    const assets = await Promise.all(
      assetIds.map(async (imageId) => {
        const blob = await storage.getImageBlob(imageId)
        return blob
          ? [{ imageId, mime: blob.type, deferred: true, queuedAt: Date.now() }]
          : []
      })
    )
    await storage.enqueueAssets(this.userId, assets.flat())
    this.scheduleFlush()
  }

  /**
   * Store an image's blobs locally so it renders immediately, and queue
   * them for upload to R2.
   */
  async enqueueAssets(
    assets: ReadonlyArray<PendingAsset & { blob: Blob }>
  ): Promise<void> {
    const { storage } = this.dependencies
    await storage.saveImageBlobs(
      assets.map(({ imageId, blob }) => ({ id: imageId, blob }))
    )
    await storage.enqueueAssets(
      this.userId,
      assets.map(({ blob: _blob, ...asset }) => ({
        ...asset,
        queuedAt: Date.now(),
      }))
    )
    // Trigger a sync to flush the queue promptly.
    this.scheduleFlush()
  }

  /**
   * Fetch an image blob from R2 (via the authenticated Worker endpoint)
   * and cache it in IndexedDB for subsequent renders.
   */
  async fetchAsset(imageId: string): Promise<Blob | undefined> {
    // Check the local cache first.
    const cached = await this.dependencies.storage.getImageBlob(imageId)
    if (cached) return cached
    if (!this.online) return undefined

    try {
      const blob = await this.dependencies.assets.fetch(imageId)
      if (blob) await this.dependencies.storage.saveImageBlob(imageId, blob)
      return blob
    } catch {
      return undefined
    }
  }

  /* ---------------------------------------------------------------- */
  /* Conflict resolution (kept for store API compat)                  */
  /* ---------------------------------------------------------------- */

  /**
   * Resolve a conflict by keeping the cloud version. Discards local
   * pending changes and updates the local cache.
   */
  async resolveConflictUseCloud(): Promise<MarkxState> {
    if (!this.conflict) throw new Error("No active conflict")
    const state = this.conflict.cloudState
    this.cloudVersion = this.conflict.cloudVersion
    await this.dependencies.storage.setCloudVersion(
      this.userId,
      this.cloudVersion
    )
    await this.dependencies.storage.setPendingSnapshot(this.userId, null)
    await this.dependencies.storage.clearDeletedImageIds(this.userId)
    this.currentState = state
    this.lastAdoptedState = cloneState(state)
    await this.dependencies.storage.saveUserState(this.userId, state)
    this.conflict = undefined
    this.setStatus("saved")
    return state
  }

  /**
   * Resolve a conflict by overwriting the cloud with the local version.
   */
  async resolveConflictOverwriteCloud(): Promise<void> {
    if (!this.currentState) return
    const state = this.currentState
    const deletedImageIds = await this.dependencies.storage.getDeletedImageIds(
      this.userId
    )

    const result = await this.dependencies.workspace.overwrite({
      state,
      deletedImageIds,
    })

    if (result.ok) {
      this.cloudVersion = result.version
      await this.dependencies.storage.setCloudVersion(
        this.userId,
        result.version
      )
      await this.dependencies.storage.clearDeletedImageIds(this.userId)
      await this.dependencies.storage.setPendingSnapshot(this.userId, null)
      this.conflict = undefined
      this.setStatus("saved")
    }
  }

  getConflict(): ConflictData | undefined {
    return this.conflict
  }

  /** The workspace cloud version last confirmed by the server. */
  getCloudVersion(): number {
    return this.cloudVersion
  }

  /**
   * Adopt a workspace state + version produced by an out-of-band server
   * operation (e.g. lifting a folder into a shared board). Caches the
   * state, advances the cloud version, and emits it as authoritative so
   * the store replaces its working state without scheduling a save.
   */
  async adoptExternalWorkspaceUpdate(
    newState: MarkxState,
    newVersion: number
  ): Promise<void> {
    if (this.destroyed) return
    this.cloudVersion = newVersion
    this.currentState = newState
    this.lastAdoptedState = cloneState(newState)
    this.localEditsSinceLoad = false
    await this.dependencies.storage.setCloudVersion(this.userId, newVersion)
    await this.dependencies.storage.saveUserState(this.userId, newState)
    await this.dependencies.storage.setPendingSnapshot(this.userId, null)
    this.setStatus("saved", newState)
  }

  /* ---------------------------------------------------------------- */
  /* Online / offline handling                                         */
  /* ---------------------------------------------------------------- */

  private attachOnlineListeners(): void {
    if (typeof window === "undefined") return
    window.addEventListener("online", this.handleOnline)
    window.addEventListener("offline", this.handleOffline)
  }

  private handleOnline = async () => {
    this.online = true

    // First login that never reached the cloud yet.
    if (!(await this.dependencies.storage.isGuestImported(this.userId))) {
      await this.refreshFromCloud()
      return
    }

    // Flush any pending snapshot that accumulated while offline (LWW).
    const pending = await this.dependencies.storage.getPendingSnapshot(
      this.userId
    )
    if (pending) {
      this.currentState = pending
      await this.sync()
    } else {
      this.setStatus("saved")
      void this.uploadRemainingAssets()
      void this.pullRemoteChanges()
    }
  }

  private handleOffline = () => {
    this.online = false
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    if (this.currentState) {
      void this.queuePending(this.currentState)
    }
    this.setStatus("offline")
  }

  /** Send the current board again after a failed save. Nothing is reloaded. */
  async retryFailedSave(): Promise<void> {
    if (this.status === "error") await this.sync()
  }

  /** Push a pending debounced edit now (page hide). */
  flushPending(): void {
    if (this.destroyed || !this.online) return
    if (!this.debounceTimer && !this.flushTimer) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.debounceTimer = null
    this.flushTimer = null
    void this.sync()
  }

  private scheduleFlush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      void this.sync()
    }, SYNC_RETRY_DEBOUNCE_MS)
  }

  private handleVisibilityChange = () => {
    if (typeof document === "undefined") return
    if (document.visibilityState !== "visible") return
    void this.pullRemoteChanges()
  }

  /**
   * Version poll while the tab is in use, far apart so Neon can suspend.
   * Returning to the tab also checks.
   */
  private startRealtimeRefresh(): void {
    if (typeof window === "undefined" || this.stopRefresh) return
    this.stopRefresh = startActivePoll(
      () => void this.pullRemoteChanges(),
      SYNC_VERSION_POLL_MS
    )
    document.addEventListener("visibilitychange", this.handleVisibilityChange)
  }

  /* ---------------------------------------------------------------- */
  /* Status + subscription                                             */
  /* ---------------------------------------------------------------- */

  getStatus(): SyncStatus {
    return this.status
  }

  /**
   * The workspace state the engine loaded from the cloud (or cache).
   * The store reads this on login to replace the guest state.
   */
  getLoadedState(): MarkxState | null {
    return this.currentState
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitStatus(authoritativeState?: MarkxState): void {
    for (const listener of this.listeners) {
      listener(this.status, this.conflict, authoritativeState)
    }
  }

  private setStatus(status: SyncStatus, authoritativeState?: MarkxState): void {
    if (this.status === status && !authoritativeState) return
    this.status = status
    this.emitStatus(authoritativeState)
  }

  /* ---------------------------------------------------------------- */
  /* Teardown                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * Flush pending changes, then tear down listeners. Called on sign-out
   * after the user confirms pending changes are synced.
   */
  async flushAndDestroy(): Promise<boolean> {
    // Destroying the engine would cancel a save that has not been sent yet.
    await this.activeSync
    // Try one final sync.
    if (this.currentState) {
      await this.sync()
      if (this.status === "saved") await this.uploadRemainingAssets()
    }
    const [pending, deletedImageIds, assetQueue] = await Promise.all([
      this.dependencies.storage.getPendingSnapshot(this.userId),
      this.dependencies.storage.getDeletedImageIds(this.userId),
      this.getReferencedAssetQueue(),
    ])
    const canClearCache =
      this.status === "saved" &&
      !pending &&
      !this.localEditsSinceLoad &&
      deletedImageIds.length === 0 &&
      assetQueue.length === 0
    this.destroy()
    return canClearCache
  }

  /**
   * Destroy the engine without syncing. Clears the per-user cache so the
   * next user starts fresh.
   */
  destroy(): void {
    this.destroyed = true
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    if (this.flushTimer) clearTimeout(this.flushTimer)
    if (this.uploadRetryTimer) clearTimeout(this.uploadRetryTimer)
    this.stopRefresh?.()
    this.stopWaitingToPull?.()
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline)
      window.removeEventListener("offline", this.handleOffline)
    }
    if (typeof document !== "undefined") {
      document.removeEventListener(
        "visibilitychange",
        this.handleVisibilityChange
      )
    }
    this.listeners.clear()
  }

  /**
   * Clear the per-user cache (called on sign-out after flush).
   */
  async clearCache(): Promise<void> {
    await this.dependencies.storage.clearUserCache(this.userId)
  }
}

export { isGuestModified } from "./state"
