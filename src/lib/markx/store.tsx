import { nanoid } from "nanoid"

import { trackEvent } from "@/lib/analytics"
import {
  deleteItems as deleteBoardItems,
  imageAssetIds,
  moveItems as moveBoardItems,
  parseBookmarkUrl,
} from "./board-items"
import { enrichLink } from "./enrich"
import { REUPLOAD_AFTER_MS } from "./image-limits"
import { prepareThreeWayMerge } from "./merge-workspace"
import { createEmptyState, nextZ } from "./state"
import { localMarkxStorage, sweepOrphanImageBlobs } from "./storage"
import type { MarkxStorage } from "./storage"
import type { SyncEngine } from "./sync"
import {
  STORE_ENRICH_BATCH_WINDOW_MS,
  STORE_PERSIST_DEBOUNCE_MS,
} from "./sync-timings"
import type {
  BoardImage,
  Bookmark,
  Folder,
  FolderColor,
  LinkMetadata,
  MarkxState,
  Note,
} from "./types"
import type { WorkspaceLocation } from "./workspace-items"
import { isVideo } from "./video"
import { youtubeOptimisticImageUrl } from "./youtube"
import { applyBookmarkMetadata } from "./bookmark-meta"

type Listener = () => void
type PositionUpdate = { id: string; x: number; y: number; z?: number }

const MAX_HISTORY = 50
const ENRICH_RESULTS_LIMIT = 500

/**
 * True when `ids` already sit above every other item, in the given order.
 * Raising them again would only rewrite and re-sync the workspace.
 */
function isAlreadyOnTop(state: MarkxState, ids: readonly string[]): boolean {
  const wanted = new Set(ids)
  let othersMax = -Infinity
  const zById = new Map<string, number>()
  for (const list of [
    state.folders,
    state.bookmarks,
    state.notes,
    state.images,
  ]) {
    for (const item of list) {
      if (wanted.has(item.id)) zById.set(item.id, item.z)
      else othersMax = Math.max(othersMax, item.z)
    }
  }
  let previous = othersMax
  for (const id of ids) {
    const z = zById.get(id)
    if (z == null || z <= previous) return false
    previous = z
  }
  return true
}

/** Pending enrich flags are session-local; never resume a shimmer after reload. */
function settleStaleEnrichStatus(state: MarkxState): MarkxState {
  if (
    !state.bookmarks.some((bookmark) => bookmark.enrichStatus === "pending")
  ) {
    return state
  }
  return {
    ...state,
    bookmarks: state.bookmarks.map((bookmark) =>
      bookmark.enrichStatus === "pending"
        ? { ...bookmark, enrichStatus: "done" as const }
        : bookmark
    ),
  }
}

export type MediaPatch = Partial<
  Pick<BoardImage, "clipId" | "thumbId" | "posterUrl" | "title">
>

export type MarkxActions = {
  undo: () => void
  redo: () => void
  raiseZ: (ids: string[]) => void
  updatePositions: (updates: PositionUpdate[]) => void
  createFolder: (
    x: number,
    y: number,
    name?: string,
    color?: FolderColor
  ) => Folder
  updateFolder: (
    id: string,
    change: Partial<Pick<Folder, "name" | "color">>
  ) => void
  /**
   * Give shortcuts the current name of the board they open. Not an undo step.
   * `titles` holds the names by board id.
   */
  nameShortcuts: (titles: ReadonlyMap<string, string>) => void
  deleteFolders: (ids: string[]) => void
  createNote: (x: number, y: number, folderId: string | null) => Note
  /**
   * Updates from one editing `session` (autosave drafts plus the final
   * commit) share a single undo step. An unchanged content is a no-op.
   */
  updateNoteContent: (
    id: string,
    content: string,
    opts?: { session?: string }
  ) => void
  setNoteStyle: (
    id: string,
    style: Partial<Pick<Note, "color" | "font" | "fontSize">>
  ) => void
  deleteNotes: (ids: string[]) => Note[]
  createImage: (meta: Omit<BoardImage, "z">) => BoardImage
  /**
   * Fill in what is only known after the item was added: its clip, or a
   * linked video's title and poster. Not an undo step; undo and redo keep it.
   * Returns false when no such item exists any more.
   */
  completeMedia: (id: string, patch: MediaPatch) => boolean
  deleteImages: (ids: string[]) => BoardImage[]
  /**
   * Returns the optimistic bookmark synchronously so callers can select it right
   * away. Open Graph metadata arrives later via a background patch. Returns
   * null when `url` is not a valid http(s) link.
   */
  createBookmark: (
    folderId: string,
    url: string,
    x: number,
    y: number
  ) => Bookmark | null
  renameBookmark: (id: string, title: string) => void
  clearBookmarkHighlights: (ids: readonly string[]) => void
  resizeItem: (
    id: string,
    rect: { x: number; width: number; height: number }
  ) => void
  resetSizes: (ids: string[]) => void
  /**
   * Move bookmarks, notes, and images to Home or a folder (see
   * board-items.ts for what can live where). Returns what moved.
   */
  moveItems: (
    ids: string[],
    target: WorkspaceLocation
  ) => { moved: number; skipped: number }
  deleteBookmarks: (ids: string[]) => Bookmark[]
  /**
   * Delete any mix of items in one undo step. Deleting a folder also
   * deletes everything inside it.
   */
  deleteItems: (ids: string[]) => {
    folders: number
    bookmarks: number
    notes: number
    images: number
    videos: number
  }
  /** Id of the latest undo step, for toast "Undo" buttons. */
  lastEntryId: () => number | null
  /**
   * Undo `entryId` only if it is still the latest step. Returns false (and
   * changes nothing) when newer changes came after it.
   */
  undoEntry: (entryId: number | null) => boolean
  markxOnboarded: () => void
  enrichMissingBookmarks: () => Promise<void>
}

export type MarkxHistory = {
  canUndo: boolean
  canRedo: boolean
}

export type MarkxStore = {
  getState: () => MarkxState
  getHistory: () => MarkxHistory
  subscribe: (listener: Listener) => () => void
  actions: MarkxActions
  getSyncEngine: () => SyncEngine | null
  attachSync: (engine: SyncEngine) => void
  detachSync: () => void
  replaceState: (newState: MarkxState, opts?: { persist?: boolean }) => void
  /**
   * Run a pending debounced save now. `unloading` also writes the guest
   * state synchronously, since async storage may not finish before unload.
   */
  flush: (opts?: { unloading?: boolean }) => void
  hydrate: () => Promise<void>
  finishHydration: () => void
  resolveConflictUseCloud: () => Promise<void>
  resolveConflictOverwriteCloud: () => Promise<void>
}

export type GuestMessage = { type: "guest-saved"; from: string }

/** Cross-tab signal for guest mode (BroadcastChannel in the browser). */
export type GuestChannel = {
  post: (message: GuestMessage) => void
  subscribe: (listener: (message: GuestMessage) => void) => () => void
}

export type MarkxStoreDependencies = {
  storage: MarkxStorage
  enrich: (input: { data: { url: string } }) => Promise<LinkMetadata>
  sweepOrphanImages: typeof sweepOrphanImageBlobs
  channel?: GuestChannel
}

function browserGuestChannel(): GuestChannel | undefined {
  if (
    typeof window === "undefined" ||
    typeof BroadcastChannel === "undefined"
  ) {
    return undefined
  }
  const channel = new BroadcastChannel("markx-guest")
  // Do not keep a test runner's event loop alive.
  ;(channel as unknown as { unref?: () => void }).unref?.()
  return {
    post: (message) => channel.postMessage(message),
    subscribe: (listener) => {
      const onMessage = (event: MessageEvent<GuestMessage>) =>
        listener(event.data)
      channel.addEventListener("message", onMessage)
      return () => channel.removeEventListener("message", onMessage)
    },
  }
}

const defaultDependencies: MarkxStoreDependencies = {
  storage: localMarkxStorage,
  enrich: enrichLink,
  sweepOrphanImages: sweepOrphanImageBlobs,
  channel: browserGuestChannel(),
}

export function createMarkxStore(
  dependencies: MarkxStoreDependencies = defaultDependencies
): MarkxStore {
  let state: MarkxState = createEmptyState()
  // Updates never mutate, so a snapshot is just the previous state object.
  // Undo then brings back the same entities, and only real changes render.
  type HistoryEntry = { id: number; snapshot: MarkxState }
  let past: HistoryEntry[] = []
  let future: HistoryEntry[] = []
  let nextEntryId = 1

  /**
   * Enrich bookkeeping, so undo/redo can restore a bookmark snapshot taken
   * while its enrich was pending without a shimmer that never ends.
   */
  const enrichInFlight = new Set<string>()
  const enrichResults = new Map<string, LinkMetadata | null>()
  /** Bounded: only recent results can matter for undo/redo snapshots. */
  const rememberEnrich = (id: string, meta: LinkMetadata | null) => {
    enrichResults.delete(id)
    enrichResults.set(id, meta)
    if (enrichResults.size > ENRICH_RESULTS_LIMIT) {
      const oldest = enrichResults.keys().next().value
      if (oldest !== undefined) enrichResults.delete(oldest)
    }
  }

  const reconcileEnrich = (snapshot: MarkxState): MarkxState => {
    if (!snapshot.bookmarks.some((b) => b.enrichStatus === "pending")) {
      return snapshot
    }
    return {
      ...snapshot,
      bookmarks: snapshot.bookmarks.map((b) => {
        if (b.enrichStatus !== "pending") return b
        if (enrichResults.has(b.id)) {
          const meta = enrichResults.get(b.id)
          return meta
            ? applyBookmarkMetadata(b, meta)
            : { ...b, enrichStatus: "done" as const }
        }
        return enrichInFlight.has(b.id)
          ? b
          : { ...b, enrichStatus: "done" as const }
      }),
    }
  }
  const listeners = new Set<Listener>()
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * When the user is logged in, this is set to the active SyncEngine so
   * that local changes are pushed to the cloud. When `null` (guest mode),
   * changes are persisted only to the local IndexedDB guest store.
   */
  let syncEngine: SyncEngine | null = null
  let syncUnsub: (() => void) | null = null
  /**
   * What the engine last got from or gave to this store. The store can be
   * ahead of it: link previews are filled in here without a save.
   */
  let engineState: MarkxState | null = null

  /**
   * Image IDs removed since the last sync. Accumulated across multiple
   * edits and flushed to the server with the next save so R2 objects can
   * be soft-deleted.
   */
  const pendingDeletedImageIds = new Set<string>()
  /** When this tab removed each asset, for as long as undo can restore it. */
  const removedAt = new Map<string, number>()
  const retireAsset = (assetId: string) => {
    pendingDeletedImageIds.add(assetId)
    removedAt.set(assetId, Date.now())
  }

  const emit = () => {
    for (const listener of listeners) listener()
  }

  let pendingSave: (() => void) | null = null
  // Lazy: Workers forbid random values in global scope, and the app-wide
  // store below is created when the server bundle loads.
  let instanceIdValue: string | null = null
  const instanceId = () => (instanceIdValue ??= nanoid())
  let hydrated = false

  /**
   * Guest mode has one IndexedDB value shared by every tab. When another tab
   * saves, adopt its state so this tab's next save does not overwrite it.
   * A tab with its own unsaved edits keeps them (last writer wins).
   */
  dependencies.channel?.subscribe((message) => {
    if (message.from === instanceId()) return
    if (!hydrated || syncEngine || saveTimer) return
    void dependencies.storage.load().then((next) => {
      if (!hydrated || syncEngine || saveTimer) return
      replaceState(next, { persist: false })
    })
  })

  /**
   * Single save path. Logged in: every user change goes straight to the
   * sync engine, which owns the only (cloud) debounce. Guest: one local
   * debounce to IndexedDB. Background patches (`sync: false`) are never sent
   * to the engine and never cancel a pending user save.
   */
  const persist = (opts?: { sync?: boolean }) => {
    if (syncEngine) {
      if (opts?.sync === false) return
      const deleted = [...pendingDeletedImageIds]
      pendingDeletedImageIds.clear()
      engineState = state
      syncEngine.onStateChange(state, deleted)
      return
    }
    if (saveTimer) clearTimeout(saveTimer)
    const run = () => {
      saveTimer = null
      pendingSave = null
      void dependencies.storage.save(state).then(() =>
        dependencies.channel?.post({
          type: "guest-saved",
          from: instanceId(),
        })
      )
    }
    pendingSave = run
    saveTimer = setTimeout(run, STORE_PERSIST_DEBOUNCE_MS)
  }

  const flush = (opts?: { unloading?: boolean }) => {
    if (syncEngine) {
      syncEngine.flushPending()
      return
    }
    if (saveTimer) clearTimeout(saveTimer)
    const hadPending = pendingSave != null
    pendingSave?.()
    if (opts?.unloading && hadPending) {
      dependencies.storage.saveBackup?.(state)
    }
  }

  let historySnapshot: MarkxHistory = { canUndo: false, canRedo: false }

  const getHistory = (): MarkxHistory => {
    const canUndo = past.length > 0
    const canRedo = future.length > 0
    if (
      historySnapshot.canUndo !== canUndo ||
      historySnapshot.canRedo !== canRedo
    ) {
      historySnapshot = { canUndo, canRedo }
    }
    return historySnapshot
  }

  /** Key of the last coalescing commit; see {@link commitCoalesced}. */
  let coalesceKey: string | null = null

  /** Apply a change and push the previous snapshot onto the undo stack. */
  const commit = (updater: (prev: MarkxState) => MarkxState) => {
    coalesceKey = null
    past.push({ id: nextEntryId++, snapshot: state })
    if (past.length > MAX_HISTORY) past.shift()
    future = []
    state = updater(state)
    emit()
    persist()
  }

  /**
   * Like {@link commit}, but consecutive calls with the same key extend the
   * last undo step instead of adding one (note drafts while typing).
   */
  const commitCoalesced = (
    key: string,
    updater: (prev: MarkxState) => MarkxState
  ) => {
    if (coalesceKey !== key || past.length === 0) {
      commit(updater)
      coalesceKey = key
      return
    }
    future = []
    state = updater(state)
    emit()
    persist()
  }

  /** Apply a change without touching history (enrich, raiseZ, etc.). */
  const patch = (
    updater: (prev: MarkxState) => MarkxState,
    opts?: { sync?: boolean }
  ) => {
    // A history-free change between two note drafts ends the coalesced
    // step, so Undo of the drafts cannot also revert this change.
    coalesceKey = null
    state = updater(state)
    emit()
    persist(opts)
  }

  function replaceState(newState: MarkxState, opts?: { persist?: boolean }) {
    state = settleStaleEnrichStatus(newState)
    engineState = newState
    past = []
    future = []
    emit()
    // Skip persist when applying a remote/cache snapshot so we don't
    // immediately schedule a redundant cloud write of the same data.
    if (opts?.persist !== false) {
      persist()
    }
  }

  /**
   * Take over a board the engine got from the cloud. Undo steps get the same
   * remote changes, so undoing keeps working and never takes back something
   * another device did.
   */
  function adoptRemoteState(next: MarkxState) {
    const previous = engineState ?? state
    const rebase = prepareThreeWayMerge(previous, next)
    const rebaseEntry = (entry: HistoryEntry): HistoryEntry => ({
      id: entry.id,
      snapshot: rebase(entry.snapshot),
    })
    state = reconcileEnrich(rebase(state))
    engineState = next
    past = past.map(rebaseEntry)
    future = future.map(rebaseEntry)
    emit()
  }

  /**
   * Adopt an undo/redo snapshot. A step can remove images (redo a delete,
   * undo an add), so their assets are retired like any other delete. When a
   * step brings images back, the save restores them, except those removed so
   * long ago that the cloud may have purged them: these are uploaded again.
   */
  function travelTo(snapshot: MarkxState) {
    const next = reconcileEnrich(snapshot)
    const before = new Set(state.images.flatMap(imageAssetIds))
    const after = new Set(next.images.flatMap(imageAssetIds))
    for (const id of before) {
      if (!after.has(id)) retireAsset(id)
    }
    const purgeable = [...after].filter(
      (id) =>
        !before.has(id) &&
        Date.now() - (removedAt.get(id) ?? Infinity) > REUPLOAD_AFTER_MS
    )
    state = next
    emit()
    persist()
    if (purgeable.length > 0) void syncEngine?.reuploadAssets(purgeable)
  }

  const actions: MarkxActions = {
    undo() {
      coalesceKey = null
      const previous = past.pop()
      if (!previous) return
      future.push({ id: previous.id, snapshot: state })
      travelTo(previous.snapshot)
    },

    redo() {
      coalesceKey = null
      const next = future.pop()
      if (!next) return
      past.push({ id: next.id, snapshot: state })
      travelTo(next.snapshot)
    },

    deleteItems(ids) {
      let counts = { folders: 0, bookmarks: 0, notes: 0, images: 0, videos: 0 }
      if (ids.length === 0) return counts
      const result = deleteBoardItems(state, ids)
      counts = result.counts
      if (Object.values(counts).every((count) => count === 0)) return counts
      for (const imageId of result.removedImageIds) {
        retireAsset(imageId)
      }
      commit(() => result.state)
      return counts
    },

    lastEntryId() {
      return past.at(-1)?.id ?? null
    },

    undoEntry(entryId) {
      if (entryId == null || past.at(-1)?.id !== entryId) return false
      actions.undo()
      return true
    },

    raiseZ(ids) {
      if (ids.length === 0 || isAlreadyOnTop(state, ids)) return
      patch((prev) => {
        let { zCounter } = prev
        const bump = new Map<string, number>()
        for (const id of ids) {
          zCounter += 1
          bump.set(id, zCounter)
        }
        return {
          ...prev,
          zCounter,
          folders: prev.folders.map((f) =>
            bump.has(f.id) ? { ...f, z: bump.get(f.id)! } : f
          ),
          bookmarks: prev.bookmarks.map((b) =>
            bump.has(b.id) ? { ...b, z: bump.get(b.id)! } : b
          ),
          notes: prev.notes.map((n) =>
            bump.has(n.id) ? { ...n, z: bump.get(n.id)! } : n
          ),
          images: prev.images.map((i) =>
            bump.has(i.id) ? { ...i, z: bump.get(i.id)! } : i
          ),
        }
      })
    },

    updatePositions(updates) {
      if (updates.length === 0) return
      const map = new Map(updates.map((u) => [u.id, u]))
      commit((prev) => ({
        ...prev,
        folders: prev.folders.map((f) => {
          const u = map.get(f.id)
          if (!u) return f
          return { ...f, x: u.x, y: u.y, z: u.z ?? f.z }
        }),
        bookmarks: prev.bookmarks.map((b) => {
          const u = map.get(b.id)
          if (!u) return b
          return { ...b, x: u.x, y: u.y, z: u.z ?? b.z }
        }),
        notes: prev.notes.map((n) => {
          const u = map.get(n.id)
          if (!u) return n
          return { ...n, x: u.x, y: u.y, z: u.z ?? n.z }
        }),
        images: prev.images.map((i) => {
          const u = map.get(i.id)
          if (!u) return i
          return { ...i, x: u.x, y: u.y, z: u.z ?? i.z }
        }),
      }))
    },

    createFolder(x, y, name = "Untitled", color) {
      let created!: Folder
      commit((prev) => {
        const { z, zCounter } = nextZ(prev)
        created = { id: nanoid(), name, ...(color && { color }), x, y, z }
        return {
          ...prev,
          zCounter,
          hasOnboarded: true,
          folders: [...prev.folders, created],
        }
      })
      trackEvent("item_added", { kind: "folder" })
      return created
    },

    updateFolder(id, change) {
      commit((prev) => ({
        ...prev,
        folders: prev.folders.map((f) =>
          f.id === id ? { ...f, ...change } : f
        ),
      }))
    },

    nameShortcuts(titles) {
      const nameOf = (f: Folder) => titles.get(f.shortcutTo ?? "") ?? f.name
      if (state.folders.every((f) => nameOf(f) === f.name)) return
      const rename = (from: MarkxState): MarkxState => ({
        ...from,
        folders: from.folders.map((f) =>
          nameOf(f) === f.name ? f : { ...f, name: nameOf(f) }
        ),
      })
      // Undo and redo must not bring the old name back.
      const renameEntry = (entry: HistoryEntry): HistoryEntry => ({
        ...entry,
        snapshot: rename(entry.snapshot),
      })
      past = past.map(renameEntry)
      future = future.map(renameEntry)
      patch(rename)
    },

    deleteFolders(ids) {
      const folderIds = new Set(state.folders.map((f) => f.id))
      actions.deleteItems(ids.filter((id) => folderIds.has(id)))
    },

    createNote(x, y, folderId) {
      let created!: Note
      commit((prev) => {
        const { z, zCounter } = nextZ(prev)
        created = {
          id: nanoid(),
          folderId,
          content: "",
          color: "yellow",
          font: "sans",
          fontSize: "m",
          x,
          y,
          z,
        }
        return {
          ...prev,
          zCounter,
          hasOnboarded: true,
          notes: [...prev.notes, created],
        }
      })
      trackEvent("item_added", { kind: "note" })
      return created
    },

    updateNoteContent(id, content, opts) {
      const current = state.notes.find((n) => n.id === id)
      if (!current || current.content === content) return
      const updater = (prev: MarkxState): MarkxState => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === id ? { ...n, content } : n)),
      })
      if (opts?.session) commitCoalesced(`note:${id}:${opts.session}`, updater)
      else commit(updater)
    },

    setNoteStyle(id, style) {
      commit((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === id ? { ...n, ...style } : n)),
      }))
    },

    deleteNotes(ids) {
      const idSet = new Set(ids)
      const removed = state.notes.filter((item) => idSet.has(item.id))
      actions.deleteItems(removed.map((item) => item.id))
      return removed
    },

    createImage(meta) {
      let created!: BoardImage
      commit((prev) => {
        const { z, zCounter } = nextZ(prev)
        created = { ...meta, z }
        return {
          ...prev,
          zCounter,
          hasOnboarded: true,
          images: [...prev.images, created],
        }
      })
      trackEvent("item_added", { kind: isVideo(created) ? "video" : "image" })
      return created
    },

    completeMedia(id, fields) {
      const complete = (from: MarkxState): MarkxState =>
        from.images.some((item) => item.id === id)
          ? {
              ...from,
              images: from.images.map((item) =>
                item.id === id ? { ...item, ...fields } : item
              ),
            }
          : from
      const next = complete(state)
      if (next === state) return false
      const completeEntry = (entry: HistoryEntry): HistoryEntry => ({
        ...entry,
        snapshot: complete(entry.snapshot),
      })
      past = past.map(completeEntry)
      future = future.map(completeEntry)
      state = next
      emit()
      persist()
      return true
    },

    deleteImages(ids) {
      const idSet = new Set(ids)
      const removed = state.images.filter((item) => idSet.has(item.id))
      actions.deleteItems(removed.map((item) => item.id))
      return removed
    },

    createBookmark(folderId, url, x, y) {
      const parsed = parseBookmarkUrl(url)
      if (!parsed.ok) return null
      const normalized = parsed.url
      const host = parsed.host
      const optimisticImage = youtubeOptimisticImageUrl(normalized)
      let created!: Bookmark
      commit((prev) => {
        const { z, zCounter } = nextZ(prev)
        created = {
          id: nanoid(),
          folderId,
          url: normalized,
          title: host.replace(/^www\./, ""),
          faviconUrl: `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
          ...(optimisticImage ? { imageUrl: optimisticImage } : {}),
          enrichStatus: "pending",
          x,
          y,
          z,
        }
        return {
          ...prev,
          zCounter,
          hasOnboarded: true,
          bookmarks: [...prev.bookmarks, created],
        }
      })
      trackEvent("item_added", { kind: "link" })

      // Enrich in the background: the card is already on the board, and waiting
      // for the scrape would delay selection and edit affordances.
      // Do not mark SyncEngine dirty — the create commit already queued a sync.
      enrichInFlight.add(created.id)
      void (async () => {
        try {
          const meta = await dependencies.enrich({ data: { url: normalized } })
          enrichInFlight.delete(created.id)
          rememberEnrich(created.id, meta)
          patch(
            (prev) => ({
              ...prev,
              bookmarks: prev.bookmarks.map((b) =>
                b.id === created.id ? applyBookmarkMetadata(b, meta) : b
              ),
            }),
            { sync: false }
          )
        } catch {
          enrichInFlight.delete(created.id)
          rememberEnrich(created.id, null)
          // Keep the optimistic card, but clear the loading shimmer.
          patch(
            (prev) => ({
              ...prev,
              bookmarks: prev.bookmarks.map((b) =>
                b.id === created.id ? { ...b, enrichStatus: "done" } : b
              ),
            }),
            { sync: false }
          )
        }
      })()

      return created
    },

    renameBookmark(id, title) {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id ? { ...b, title } : b
        ),
      }))
    },

    clearBookmarkHighlights(ids) {
      const idSet = new Set(ids)
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.highlight && idSet.has(b.id) ? { ...b, highlight: undefined } : b
        ),
      }))
    },

    resizeItem(id, rect) {
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id
            ? { ...b, x: rect.x, width: rect.width, height: rect.height }
            : b
        ),
        notes: prev.notes.map((n) =>
          n.id === id
            ? { ...n, x: rect.x, width: rect.width, height: rect.height }
            : n
        ),
        images: prev.images.map((i) =>
          i.id === id
            ? { ...i, x: rect.x, width: rect.width, height: rect.height }
            : i
        ),
      }))
    },

    resetSizes(ids) {
      const idSet = new Set(ids)
      commit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) => {
          if (!idSet.has(b.id)) return b
          const { width: _w, height: _h, ...rest } = b
          return rest
        }),
        notes: prev.notes.map((n) => {
          if (!idSet.has(n.id)) return n
          const { width: _w, height: _h, ...rest } = n
          return rest
        }),
        images: prev.images.map((i) => {
          if (!idSet.has(i.id)) return i
          const { width: _w, height: _h, ...rest } = i
          return rest
        }),
      }))
    },

    moveItems(ids, target) {
      const result = moveBoardItems(state, ids, target)
      if (result.moved > 0) commit(() => result.state)
      return { moved: result.moved, skipped: result.skipped }
    },

    deleteBookmarks(ids) {
      const idSet = new Set(ids)
      const removed = state.bookmarks.filter((item) => idSet.has(item.id))
      actions.deleteItems(removed.map((item) => item.id))
      return removed
    },

    markxOnboarded() {
      patch((prev) =>
        prev.hasOnboarded ? prev : { ...prev, hasOnboarded: true }
      )
    },

    async enrichMissingBookmarks() {
      const missing = state.bookmarks.filter((b) => !b.imageUrl)
      if (missing.length === 0) return

      // Instant YouTube thumbnails while oEmbed / R2 mirror runs in enrich.
      const youtubeImages = new Map<string, string>()
      for (const bookmark of missing) {
        const imageUrl = youtubeOptimisticImageUrl(bookmark.url)
        if (imageUrl) youtubeImages.set(bookmark.id, imageUrl)
      }
      if (youtubeImages.size > 0) {
        patch(
          (prev) => ({
            ...prev,
            bookmarks: prev.bookmarks.map((b) => {
              const imageUrl = youtubeImages.get(b.id)
              return imageUrl && !b.imageUrl ? { ...b, imageUrl } : b
            }),
          }),
          { sync: false }
        )
      }

      // Fetches run in parallel, but results land in separate tasks — React
      // can't batch across them, so one patch per response would mean one
      // full workspace re-render per bookmark. Collect results and commit
      // them in waves instead. `null` marks a failed enrich (clear shimmer).
      const pendingMeta = new Map<string, LinkMetadata | null>()
      let flushTimer: ReturnType<typeof setTimeout> | null = null

      const flushEnrich = () => {
        flushTimer = null
        if (pendingMeta.size === 0) return
        const batch = new Map(pendingMeta)
        pendingMeta.clear()
        patch(
          (prev) => ({
            ...prev,
            bookmarks: prev.bookmarks.map((b) => {
              if (!batch.has(b.id)) return b
              const meta = batch.get(b.id)
              return meta
                ? applyBookmarkMetadata(b, meta)
                : { ...b, enrichStatus: "done" as const }
            }),
          }),
          { sync: false }
        )
      }

      await Promise.all(
        missing.map(async (bookmark) => {
          try {
            const meta = await dependencies.enrich({
              data: { url: bookmark.url },
            })
            pendingMeta.set(bookmark.id, meta)
            rememberEnrich(bookmark.id, meta)
          } catch {
            pendingMeta.set(bookmark.id, null)
            rememberEnrich(bookmark.id, null)
          }
          flushTimer ??= setTimeout(flushEnrich, STORE_ENRICH_BATCH_WINDOW_MS)
        })
      )

      const cancelPendingFlush = () => {
        if (flushTimer) clearTimeout(flushTimer)
        flushTimer = null
      }
      cancelPendingFlush()
      flushEnrich()
    },
  }

  return {
    getState: () => state,
    getHistory,
    subscribe: (listener: Listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    actions,
    getSyncEngine: () => syncEngine,
    attachSync(engine: SyncEngine) {
      syncUnsub?.()
      // A debounced guest save must not run after login: it would write the
      // account workspace into the shared guest store.
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      pendingSave = null
      syncEngine = engine
      engineState = null
      // Only sent when the board changed outside this tab. Plain save acks
      // never carry a state.
      syncUnsub = engine.subscribe((_status, _conflict, authoritativeState) => {
        if (!authoritativeState || syncEngine !== engine) return
        adoptRemoteState(authoritativeState)
      })
    },
    detachSync() {
      syncUnsub?.()
      syncUnsub = null
      syncEngine = null
      engineState = null
      pendingDeletedImageIds.clear()
    },
    flush,
    replaceState,
    async hydrate() {
      state = settleStaleEnrichStatus(await dependencies.storage.load())
      hydrated = true
      past = []
      future = []
      emit()
      void actions.enrichMissingBookmarks()
      const referencedImageIds = new Set(state.images.flatMap(imageAssetIds))
      void dependencies.sweepOrphanImages(referencedImageIds)
    },
    finishHydration() {
      hydrated = true
      state = settleStaleEnrichStatus(state)
      emit()
      void actions.enrichMissingBookmarks()
      const referencedImageIds = new Set(state.images.flatMap(imageAssetIds))
      void dependencies.sweepOrphanImages(referencedImageIds)
    },
    async resolveConflictUseCloud() {
      if (!syncEngine) return
      const cloudState = await syncEngine.resolveConflictUseCloud()
      state = settleStaleEnrichStatus(cloudState)
      past = []
      future = []
      emit()
    },
    async resolveConflictOverwriteCloud() {
      if (!syncEngine) return
      await syncEngine.resolveConflictOverwriteCloud()
    },
  }
}

export const store = createMarkxStore()

export {
  MarkxProvider,
  useMarkxActions,
  useMarkxHistory,
  useMarkxImageIngest,
  useMarkxState,
  useMarkxStore,
} from "./store-react"
export type { InitialSyncStatus, MarkxStoreApi } from "./store-react"
