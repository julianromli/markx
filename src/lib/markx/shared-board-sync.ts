import {
  SYNC_RETRY_DEBOUNCE_MS,
  SYNC_STATE_DEBOUNCE_MS,
} from "@/lib/markx/sync-timings"
import { threeWayMergeWorkspaceStates } from "@/lib/markx/merge-workspace"
import type { SharedBoardSaveResult } from "@/lib/markx/shared-board"
import type { MarkxState } from "@/lib/markx/types"

export type SharedBoardSyncStatus = "saved" | "saving" | "offline" | "error"

type SharedBoardSyncListener = (
  status: SharedBoardSyncStatus,
  /** When set, the store should adopt this as the authoritative state. */
  authoritativeState?: MarkxState
) => void

export type SharedBoardSyncDependency = {
  save: (input: {
    boardId: string
    state: MarkxState
    /** The board as last received, so the server knows what changed here. */
    baseState: MarkxState
    baseVersion: number
    deletedImageIds: string[]
  }) => Promise<SharedBoardSaveResult>
}

/**
 * SharedBoardSyncEngine orchestrates local ↔ cloud sync for a single shared
 * board (owner or editor). The server merges each save with what others
 * changed; this client adopts the result and keeps edits made meanwhile.
 */
export class SharedBoardSyncEngine {
  private boardId: string
  private cloudVersion: number
  private currentState: MarkxState
  /** The board as last received from the server. */
  private serverState: MarkxState
  private deletedImageIds: string[] = []
  private status: SharedBoardSyncStatus = "saving"
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private activeSync: Promise<void> | null = null
  private online = true
  private listeners = new Set<SharedBoardSyncListener>()
  private destroyed = false
  /** The board was closed while edits still wait for a connection. */
  private closing = false
  private editGeneration = 0
  /** The last edit that reached the server. */
  private savedGeneration = 0
  private deps: SharedBoardSyncDependency

  constructor(
    boardId: string,
    initialState: MarkxState,
    initialVersion: number,
    deps: SharedBoardSyncDependency
  ) {
    this.boardId = boardId
    this.cloudVersion = initialVersion
    this.currentState = initialState
    this.serverState = initialState
    this.deps = deps
    this.online = typeof navigator !== "undefined" ? navigator.onLine : true
    this.setStatus("saved")
    this.attachOnlineListeners()
  }

  getBoardId(): string {
    return this.boardId
  }

  getLoadedState(): MarkxState {
    return this.currentState
  }

  getStatus(): SharedBoardSyncStatus {
    return this.status
  }

  /**
   * Called by the view whenever local state changes. Debounces and
   * coalesces writes into a single sync.
   */
  onStateChange(state: MarkxState, deletedImageIds: string[] = []): void {
    if (this.destroyed) return
    this.currentState = state
    this.editGeneration += 1
    if (deletedImageIds.length > 0) {
      this.deletedImageIds = [...this.deletedImageIds, ...deletedImageIds]
    }

    if (!this.online) {
      this.setStatus("offline")
      return
    }

    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      void this.sync()
    }, SYNC_STATE_DEBOUNCE_MS)
  }

  private hasUnsavedEdits(): boolean {
    return this.editGeneration !== this.savedGeneration
  }

  /** Push unsaved edits to the server, which merges them. */
  private sync(): Promise<void> {
    if (this.destroyed || !this.online || !this.hasUnsavedEdits()) {
      return Promise.resolve()
    }
    this.activeSync ??= this.runSync().finally(() => {
      this.activeSync = null
    })
    return this.activeSync
  }

  private async runSync(): Promise<void> {
    this.clearTimers()
    this.setStatus("saving")

    const sentState = this.currentState
    const sentGeneration = this.editGeneration
    const sentDeleted = new Set(this.deletedImageIds)

    let result: SharedBoardSaveResult
    try {
      result = await this.deps.save({
        boardId: this.boardId,
        state: sentState,
        baseState: this.serverState,
        baseVersion: this.cloudVersion,
        deletedImageIds: [...sentDeleted],
      })
    } catch {
      // Network error: the next edit or online event sends it again.
      if (!this.isDestroyed()) this.setStatus("offline")
      return
    }
    if (this.isDestroyed()) return

    if (!result.ok) {
      this.setStatus("error")
      return
    }

    this.cloudVersion = result.version
    this.savedGeneration = sentGeneration
    this.deletedImageIds = this.deletedImageIds.filter(
      (id) => !sentDeleted.has(id)
    )
    this.serverState = result.state
    // Add what others changed, and keep edits made during the save.
    this.currentState = threeWayMergeWorkspaceStates(
      sentState,
      this.currentState,
      result.state
    )
    this.setStatus("saved", this.currentState)
    if (this.hasUnsavedEdits()) this.scheduleFlush()
  }

  private clearTimers(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.debounceTimer = null
    this.flushTimer = null
  }

  private scheduleFlush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = setTimeout(() => void this.sync(), SYNC_RETRY_DEBOUNCE_MS)
  }

  /* ---------------------------------------------------------------- */
  /* Online / offline handling                                         */
  /* ---------------------------------------------------------------- */

  private attachOnlineListeners(): void {
    if (typeof window === "undefined") return
    window.addEventListener("online", this.handleOnline)
    window.addEventListener("offline", this.handleOffline)
  }

  private handleOnline = () => {
    this.online = true
    if (this.closing) void this.flushAndDestroy()
    else if (this.hasUnsavedEdits()) void this.sync()
    else this.setStatus("saved")
  }

  private handleOffline = () => {
    this.online = false
    this.clearTimers()
    this.setStatus("offline")
  }

  /* ---------------------------------------------------------------- */
  /* Status + subscription                                            */
  /* ---------------------------------------------------------------- */

  subscribe(listener: SharedBoardSyncListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private setStatus(
    status: SharedBoardSyncStatus,
    authoritativeState?: MarkxState
  ): void {
    if (this.status === status && !authoritativeState) return
    this.status = status
    for (const listener of this.listeners) {
      listener(status, authoritativeState)
    }
  }

  /* ---------------------------------------------------------------- */
  /* Teardown                                                         */
  /* ---------------------------------------------------------------- */

  private isDestroyed(): boolean {
    return this.destroyed
  }

  /**
   * Send what is left, then tear down. Without a connection the engine stays
   * around after the board is closed and does this on reconnect.
   */
  async flushAndDestroy(): Promise<void> {
    // A save on its way does not include edits made after it started.
    await this.activeSync
    await this.sync()
    // A refused save would only be refused again.
    this.closing = this.hasUnsavedEdits() && this.status !== "error"
    if (!this.closing) this.destroy()
  }

  destroy(): void {
    this.destroyed = true
    this.clearTimers()
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline)
      window.removeEventListener("offline", this.handleOffline)
    }
    this.listeners.clear()
  }
}
