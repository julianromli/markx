import { STORAGE_LIMIT_BYTES } from "@/lib/markx/image-limits"
import { afterEach, describe, expect, it, vi } from "vitest"

import { createDemoState, createEmptyState } from "@/lib/markx/seed"
import { SyncEngine } from "@/lib/markx/sync"
import type { SyncEngineDependencies, UploadResult } from "@/lib/markx/sync"
import { SYNC_VERSION_POLL_MS } from "@/lib/markx/sync-timings"
import type { PendingBase } from "@/lib/markx/storage"
import type { MarkxState } from "@/lib/markx/types"

function stateWithFolder(id: string): MarkxState {
  return {
    ...createEmptyState(),
    folders: [{ id, name: id, x: 0, y: 0, z: 1 }],
  }
}

/** The board sent by the last save. */
function savedState(save: { mock: { calls: unknown[][] } }): MarkxState {
  return (save.mock.calls.at(-1)?.[0] as { state: MarkxState }).state
}

function createDependencies(opts?: {
  cached?: MarkxState | null
  pending?: MarkxState | null
  pendingBase?: PendingBase | null
  cloud?: MarkxState
  guestState?: MarkxState
  guestImported?: boolean
  saveResult?: Awaited<ReturnType<SyncEngineDependencies["workspace"]["save"]>>
  importGuestResult?: Awaited<
    ReturnType<SyncEngineDependencies["workspace"]["importGuest"]>
  >
  importGuestImpl?: SyncEngineDependencies["workspace"]["importGuest"]
}) {
  let pending = opts?.pending ?? null
  let pendingBase = opts?.pendingBase ?? null
  let guestImported = opts?.guestImported ?? true
  const cachedState =
    opts && "cached" in opts ? (opts.cached ?? null) : createEmptyState()
  const cloud = opts?.cloud ?? stateWithFolder("cloud")
  const guestState = opts?.guestState ?? createEmptyState()
  const save = vi.fn(async () =>
    opts?.saveResult
      ? opts.saveResult
      : {
          ok: true as const,
          version: 2,
          updatedAt: "now",
          state: cloud,
        }
  )
  const overwrite = vi.fn(async (input: { state: MarkxState }) => ({
    ok: true as const,
    version: 3,
    updatedAt: "now",
    state: input.state,
  }))
  const importGuest =
    opts?.importGuestImpl ??
    vi.fn(async () =>
      opts?.importGuestResult
        ? opts.importGuestResult
        : {
            ok: true as const,
            version: 2,
            updatedAt: "now",
            state: guestState,
          }
    )
  const resetGuestState = vi.fn(async () => createDemoState())
  const markGuestImported = vi.fn(async () => {
    guestImported = true
  })
  const enqueueAssets = vi.fn(async () => {})
  const getImageBlob = vi.fn(async () => undefined as Blob | undefined)
  const dependencies: SyncEngineDependencies = {
    workspace: {
      load: vi.fn(async () => ({
        id: "workspace",
        userId: "user-1",
        state: cloud,
        version: 2,
        updatedAt: "now",
      })),
      getVersion: vi.fn(async () => 2),
      save,
      importGuest,
      overwrite,
    },
    assets: {
      reportStorage: vi.fn(),
      upload: vi.fn(async () => ({ ok: true })),
      fetch: vi.fn(async () => undefined),
    },
    storage: {
      loadGuestState: vi.fn(async () => guestState),
      resetGuestState,
      loadUserState: vi.fn(async () => cachedState),
      saveUserState: vi.fn(async () => {}),
      clearUserCache: vi.fn(async () => {}),
      getCloudVersion: vi.fn(async () => 1),
      setCloudVersion: vi.fn(async () => {}),
      isGuestImported: vi.fn(async () => guestImported),
      markGuestImported,
      getPendingSnapshot: vi.fn(async () => pending),
      getPendingEdits: vi.fn(async () =>
        pending ? { state: pending, base: pendingBase } : null
      ),
      setPendingSnapshot: vi.fn(async (_userId, state, base) => {
        pending = state
        pendingBase = state && base ? base : null
      }),
      addDeletedImageIds: vi.fn(async () => []),
      getDeletedImageIds: vi.fn(async () => []),
      clearDeletedImageIds: vi.fn(async () => {}),
      getAssetQueue: vi.fn(async () => []),
      enqueueAssets,
      removeAssetsFromQueue: vi.fn(async () => {}),
      touchQueuedAssets: vi.fn(async () => {}),
      dropQueuedAssetsBefore: vi.fn(async () => {}),
      saveImageBlob: vi.fn(async () => {}),
      saveImageBlobs: vi.fn(async () => {}),
      getImageBlob,
    },
  }
  return {
    dependencies,
    save,
    overwrite,
    importGuest,
    resetGuestState,
    markGuestImported,
    enqueueAssets,
    getImageBlob,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("SyncEngine optimistic sync", () => {
  it("uses injected workspace and storage adapters", async () => {
    const { dependencies } = createDependencies()
    const engine = await SyncEngine.createFromCache("user-1", dependencies)

    const refreshed = await engine.refreshFromCloud()

    expect(dependencies.storage.loadUserState).toHaveBeenCalledWith("user-1")
    expect(dependencies.workspace.load).toHaveBeenCalledTimes(1)
    expect(refreshed?.folders[0]?.id).toBe("cloud")
    engine.destroy()
  })

  it("adopts cloud on explicit refreshFromCloud bootstrap", async () => {
    const remote = stateWithFolder("remote")
    const { dependencies } = createDependencies({
      cached: stateWithFolder("local"),
      cloud: remote,
    })
    dependencies.workspace.load = vi.fn(async () => ({
      id: "workspace",
      userId: "user-1",
      state: remote,
      version: 5,
      updatedAt: "later",
    }))

    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    const refreshed = await engine.refreshFromCloud()

    expect(refreshed).toBe(remote)
    expect(engine.getCloudVersion()).toBe(5)
    engine.destroy()
  })

  it("adopts a newer cloud version on its own only without unsaved edits", async () => {
    const clean = createDependencies().dependencies
    const cleanEngine = await SyncEngine.createFromCache("user-1", clean)
    expect(await cleanEngine.adoptNewerCloudIfClean()).toBe(true)
    expect(cleanEngine.getLoadedState()?.folders[0]?.id).toBe("cloud")
    cleanEngine.destroy()

    const edited = createDependencies().dependencies
    const editedEngine = await SyncEngine.createFromCache("user-1", edited)
    editedEngine.onStateChange(stateWithFolder("mine"))
    expect(await editedEngine.adoptNewerCloudIfClean()).toBe(false)
    expect(edited.workspace.load).not.toHaveBeenCalled()
    editedEngine.destroy()
  })

  it("keeps an edit made while the newer cloud version is loading", async () => {
    const { dependencies } = createDependencies()
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    const load = dependencies.workspace.load
    dependencies.workspace.load = vi.fn(async () => {
      engine.onStateChange(stateWithFolder("mine"))
      return load()
    })

    expect(await engine.adoptNewerCloudIfClean()).toBe(false)
    expect(engine.getLoadedState()?.folders[0]?.id).toBe("mine")
    engine.destroy()
  })

  it("probes version on the poll interval without full load when unchanged", async () => {
    vi.useFakeTimers()
    const { dependencies } = createDependencies()
    dependencies.storage.getCloudVersion = vi.fn(async () => 2)
    dependencies.workspace.getVersion = vi.fn(async () => 2)

    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    await vi.advanceTimersByTimeAsync(SYNC_VERSION_POLL_MS)
    expect(dependencies.workspace.getVersion).not.toHaveBeenCalled()

    window.dispatchEvent(new Event("pointermove"))
    expect(dependencies.workspace.getVersion).toHaveBeenCalledTimes(1)
    expect(dependencies.workspace.load).not.toHaveBeenCalled()
    engine.destroy()
  })

  it("saves local state as last writer", async () => {
    vi.useFakeTimers()
    const local = stateWithFolder("laptop-folder")
    const { dependencies, save } = createDependencies({
      saveResult: {
        ok: true,
        version: 5,
        updatedAt: "now",
        state: local,
      },
    })
    const engine = await SyncEngine.createFromCache("user-1", dependencies)

    engine.onStateChange(local)
    await vi.advanceTimersByTimeAsync(1500)

    expect(engine.getStatus()).toBe("saved")
    expect(engine.getLoadedState()?.folders[0]?.id).toBe("laptop-folder")
    expect(save).toHaveBeenCalledTimes(1)
    engine.destroy()
  })

  it("sends the same edits again when a failed save is retried", async () => {
    vi.useFakeTimers()
    const local = stateWithFolder("laptop-folder")
    const { dependencies, save } = createDependencies()
    save.mockResolvedValueOnce({
      ok: false,
      reason: "error",
      message: "Workspace not found",
    } as never)
    const engine = await SyncEngine.createFromCache("user-1", dependencies)

    engine.onStateChange(local)
    await vi.advanceTimersByTimeAsync(1500)
    expect(engine.getStatus()).toBe("error")

    await engine.retryFailedSave()

    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: local })
    )
    expect(engine.getStatus()).toBe("saved")
    expect(dependencies.workspace.load).not.toHaveBeenCalled()
    engine.destroy()
  })

  it("merges local and cloud additions when save returns conflict", async () => {
    vi.useFakeTimers()
    const local = stateWithFolder("laptop-folder")
    const cloud = stateWithFolder("extension-folder")
    const { dependencies, save } = createDependencies()
    save.mockResolvedValueOnce({
      ok: false,
      reason: "conflict",
      cloudVersion: 4,
      cloudState: cloud,
      cloudUpdatedAt: "later",
    })

    save.mockResolvedValueOnce({
      ok: true,
      version: 5,
      updatedAt: "later",
      state: cloud,
    })

    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    engine.onStateChange(local)
    await vi.advanceTimersByTimeAsync(1500)

    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ baseVersion: 4 })
    )
    const written = savedState(save)
    expect(written.folders.map((folder) => folder.id)).toEqual([
      "extension-folder",
      "laptop-folder",
    ])
    expect(engine.getStatus()).toBe("saved")
    expect(engine.getConflict()).toBeUndefined()
    expect(engine.getLoadedState()?.folders.map((folder) => folder.id)).toEqual(
      ["extension-folder", "laptop-folder"]
    )
    expect(engine.getCloudVersion()).toBe(5)
    engine.destroy()
  })

  it("keeps mid-save local edits without merging cloud entities", async () => {
    vi.useFakeTimers()
    const sent = stateWithFolder("sent-folder")
    const duringSave = stateWithFolder("during-folder")
    let resolveSave!: (value: {
      ok: true
      version: number
      updatedAt: string
      state: MarkxState
    }) => void
    const saveGate = new Promise<{
      ok: true
      version: number
      updatedAt: string
      state: MarkxState
    }>((resolve) => {
      resolveSave = resolve
    })
    const { dependencies, save } = createDependencies()
    save.mockImplementation(async () => saveGate)

    const engine = await SyncEngine.createFromCache("user-1", dependencies)

    engine.onStateChange(sent)
    await vi.advanceTimersByTimeAsync(1500)
    expect(save).toHaveBeenCalledTimes(1)

    engine.onStateChange(duringSave)
    resolveSave({
      ok: true,
      version: 5,
      updatedAt: "now",
      state: sent,
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(engine.getLoadedState()?.folders.map((folder) => folder.id)).toEqual(
      ["during-folder"]
    )
    engine.destroy()
  })

  it("keeps the per-user cache when logout cannot sync pending changes", async () => {
    const { dependencies } = createDependencies({
      saveResult: {
        ok: false,
        reason: "error",
        message: "offline",
      },
    })
    const engine = await SyncEngine.createFromCache("user-1", dependencies)

    engine.onStateChange(stateWithFolder("pending"))
    const canClearCache = await engine.flushAndDestroy()

    expect(canClearCache).toBe(false)
    expect(dependencies.storage.setPendingSnapshot).toHaveBeenCalled()
  })
})

describe("SyncEngine unsent edits after a reload", () => {
  const withFolders = (...ids: string[]): MarkxState => ({
    ...createEmptyState(),
    folders: ids.map((id) => ({ id, name: id, x: 0, y: 0, z: 1 })),
  })
  const folderIds = (state: MarkxState | null | undefined) =>
    state?.folders.map((folder) => folder.id).sort()
  const failed = { ok: false as const, reason: "error" as const, message: "x" }
  const movedOn = (cloudState: MarkxState) => ({
    ok: false as const,
    reason: "conflict" as const,
    cloudVersion: 9,
    cloudState,
    cloudUpdatedAt: "now",
  })

  it("sends a failed save again once the next page has a session", async () => {
    vi.useFakeTimers()
    const edited = withFolders("old", "new")
    const { dependencies, save } = createDependencies({
      cached: withFolders("old"),
    })
    save.mockResolvedValueOnce(failed)
    const first = await SyncEngine.createFromCache("user-1", dependencies)
    first.onStateChange(edited)
    await vi.advanceTimersByTimeAsync(1500)
    expect(first.getStatus()).toBe("error")
    first.destroy()

    const second = await SyncEngine.createFromCache("user-1", dependencies)
    expect(folderIds(second.getLoadedState())).toEqual(["new", "old"])
    expect(save).toHaveBeenCalledTimes(1)

    await second.resendUnsentEdits()
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: edited, baseVersion: 1 })
    )
    expect(second.getStatus()).toBe("saved")
    expect(await dependencies.storage.getPendingSnapshot("user-1")).toBeNull()

    await second.resendUnsentEdits()
    expect(save).toHaveBeenCalledTimes(2)
    second.destroy()
  })

  it("merges with the base from before the reload when the cloud moved", async () => {
    const { dependencies, save } = createDependencies({
      cached: withFolders("kept", "mine"),
      pending: withFolders("kept", "mine"),
      pendingBase: { state: withFolders("kept", "deleted-here"), version: 4 },
    })
    save.mockResolvedValueOnce(
      movedOn(withFolders("kept", "deleted-here", "theirs"))
    )
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    await engine.resendUnsentEdits()

    expect(folderIds(savedState(save))).toEqual(["kept", "mine", "theirs"])
    engine.destroy()
  })

  it("keeps both sides for edits queued by an older app version", async () => {
    const { dependencies, save } = createDependencies({
      cached: withFolders("mine"),
      pending: withFolders("mine"),
    })
    save.mockResolvedValueOnce(movedOn(withFolders("theirs")))
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    await engine.resendUnsentEdits()

    expect(folderIds(savedState(save))).toEqual(["mine", "theirs"])
    engine.destroy()
  })

  it("ignores an outdated snapshot from an older app version", async () => {
    const { dependencies, save } = createDependencies({
      cached: withFolders("current"),
      pending: withFolders("outdated"),
    })
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    await engine.resendUnsentEdits()

    expect(folderIds(engine.getLoadedState())).toEqual(["current"])
    expect(save).not.toHaveBeenCalled()
    expect(await dependencies.storage.getPendingSnapshot("user-1")).toBeNull()
    engine.destroy()
  })

  it("does not replace edits it still cannot send at login", async () => {
    const { dependencies } = createDependencies({
      cached: withFolders("mine"),
      pending: withFolders("mine"),
      pendingBase: { state: createEmptyState(), version: 1 },
      saveResult: failed,
    })
    const engine = await SyncEngine.create("user-1", dependencies)

    expect(dependencies.workspace.load).not.toHaveBeenCalled()
    expect(folderIds(engine.getLoadedState())).toEqual(["mine"])
    expect(engine.getStatus()).toBe("error")
    engine.destroy()
  })

  it("finishes a save in progress before signing out", async () => {
    const { dependencies, save } = createDependencies({
      cached: withFolders("mine"),
      pending: withFolders("mine"),
      pendingBase: { state: createEmptyState(), version: 1 },
    })
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    const resend = engine.resendUnsentEdits()

    expect(await engine.flushAndDestroy()).toBe(true)
    await resend
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ state: withFolders("mine") })
    )
    expect(await dependencies.storage.getPendingSnapshot("user-1")).toBeNull()
  })

  it("does not save after the user signed out during an upload", async () => {
    const { dependencies, save } = createDependencies({
      cached: withFolders("mine"),
      pending: withFolders("mine"),
      pendingBase: { state: createEmptyState(), version: 1 },
    })
    let finishQueueRead = () => {}
    dependencies.storage.getDeletedImageIds = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          finishQueueRead = () => resolve([])
        })
    )
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    const resend = engine.resendUnsentEdits()
    await vi.waitFor(() =>
      expect(dependencies.storage.getDeletedImageIds).toHaveBeenCalled()
    )
    engine.destroy()
    finishQueueRead()
    await resend

    expect(save).not.toHaveBeenCalled()
    expect(
      folderIds(await dependencies.storage.getPendingSnapshot("user-1"))
    ).toEqual(["mine"])
  })

  it("queues edits before the save finishes, in case the page closes", async () => {
    vi.useFakeTimers()
    const { dependencies, save } = createDependencies()
    save.mockReturnValueOnce(new Promise(() => {}) as never)
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    engine.onStateChange(withFolders("mine"))
    await vi.advanceTimersByTimeAsync(1500)

    expect(
      folderIds(await dependencies.storage.getPendingSnapshot("user-1"))
    ).toEqual(["mine"])
    engine.destroy()
  })
})

describe("SyncEngine first-login guest bootstrap", () => {
  it("discards modified guest data and loads cloud on login", async () => {
    const guest = stateWithFolder("guest-folder")
    const cloud = stateWithFolder("cloud-folder")
    const { dependencies, importGuest, markGuestImported, resetGuestState } =
      createDependencies({
        guestImported: false,
        guestState: guest,
        cached: null,
        cloud,
      })

    const engine = await SyncEngine.create("user-1", dependencies)

    expect(importGuest).not.toHaveBeenCalled()
    expect(dependencies.workspace.load).toHaveBeenCalled()
    expect(engine.getLoadedState()?.folders[0]?.id).toBe("cloud-folder")
    expect(markGuestImported).toHaveBeenCalledWith("user-1")
    expect(resetGuestState).toHaveBeenCalled()
    expect(engine.getStatus()).toBe("saved")
    expect(engine.getConflict()).toBeUndefined()
    engine.destroy()
  })

  it("finalizes bootstrap from an empty cloud without importing guest", async () => {
    const { dependencies, importGuest, markGuestImported, resetGuestState } =
      createDependencies({
        guestImported: false,
        guestState: stateWithFolder("guest-folder"),
        cached: null,
        cloud: createEmptyState(),
      })

    const engine = await SyncEngine.create("user-1", dependencies)

    expect(importGuest).not.toHaveBeenCalled()
    expect(dependencies.workspace.load).toHaveBeenCalled()
    expect(engine.getLoadedState()?.folders).toEqual([])
    expect(markGuestImported).toHaveBeenCalledWith("user-1")
    expect(resetGuestState).toHaveBeenCalled()
    engine.destroy()
  })
})

describe("SyncEngine image uploads", () => {
  type Queue = Awaited<
    ReturnType<SyncEngineDependencies["storage"]["getAssetQueue"]>
  >

  function stateWithImage(): MarkxState {
    return {
      ...createEmptyState(),
      images: [
        {
          id: "img",
          folderId: null,
          imageId: "original",
          thumbId: "preview",
          mime: "image/png",
          naturalWidth: 10,
          naturalHeight: 10,
          x: 0,
          y: 0,
          z: 1,
        },
      ],
    }
  }

  function setup() {
    const { dependencies, save } = createDependencies({
      cached: stateWithImage(),
      cloud: stateWithImage(),
    })
    let queue: Queue = [
      { imageId: "original", mime: "image/png", deferred: true },
      { imageId: "preview", mime: "image/webp" },
    ]
    const log: string[] = []
    dependencies.storage.getAssetQueue = vi.fn(async () => queue)
    dependencies.storage.removeAssetsFromQueue = vi.fn(async (_user, ids) => {
      queue = queue.filter((asset) => !ids.includes(asset.imageId))
    })
    dependencies.storage.getImageBlob = vi.fn(async (id) => new Blob([id]))
    dependencies.assets.upload = vi.fn(async ({ imageId }) => {
      log.push(imageId)
      return { ok: true }
    })
    save.mockImplementation(async () => {
      log.push("save")
      return {
        ok: true as const,
        version: 2,
        updatedAt: "now",
        state: stateWithImage(),
      }
    })
    return { dependencies, log, getQueue: () => queue }
  }

  it("uploads previews before the save and originals after it", async () => {
    const { dependencies, log, getQueue } = setup()
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    engine.onStateChange(stateWithImage())

    expect(await engine.flushAndDestroy()).toBe(true)
    expect(log).toEqual(["preview", "save", "original"])
    expect(getQueue()).toEqual([])
  })

  it("keeps a failed upload queued and the local cache intact", async () => {
    const { dependencies, getQueue } = setup()
    dependencies.assets.upload = vi.fn(async ({ imageId }) => ({
      ok: imageId !== "original",
    }))
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    engine.onStateChange(stateWithImage())

    expect(await engine.flushAndDestroy()).toBe(false)
    expect(getQueue().map((asset) => asset.imageId)).toEqual(["original"])
  })

  it("resumes uploads left by a closed tab once the cloud loads", async () => {
    const { dependencies, log } = setup()
    const engine = await SyncEngine.create("user-1", dependencies)
    await vi.waitFor(() =>
      expect([...log].sort()).toEqual(["original", "preview"])
    )
    engine.destroy()
  })

  it("retries a failed original on its own, without another edit", async () => {
    vi.useFakeTimers()
    const { dependencies, getQueue } = setup()
    let failures = 2
    dependencies.assets.upload = vi.fn(async ({ imageId }) => ({
      ok: imageId !== "original" || failures-- <= 0,
    }))
    const engine = await SyncEngine.create("user-1", dependencies)
    await vi.advanceTimersByTimeAsync(0)
    expect(getQueue().map((asset) => asset.imageId)).toEqual(["original"])

    await vi.advanceTimersByTimeAsync(60_000)
    expect(getQueue()).toEqual([])
    engine.destroy()
  })

  it("gives up on a rejected upload instead of resending it forever", async () => {
    vi.useFakeTimers()
    const { dependencies } = setup()
    const upload = vi.fn(async () => ({ ok: false }))
    dependencies.assets.upload = upload
    const engine = await SyncEngine.create("user-1", dependencies)
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    const attempts = upload.mock.calls.length
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(upload.mock.calls.length).toBe(attempts)
    engine.destroy()
  })

  it("stops sending files when the storage is full, until a delete", async () => {
    vi.useFakeTimers()
    const { dependencies, getQueue } = setup()
    const upload = vi.fn(async (): Promise<UploadResult> => ({
      ok: false,
      reason: "storage_full",
    }))
    dependencies.assets.upload = upload
    const engine = await SyncEngine.create("user-1", dependencies)
    engine.onStateChange(stateWithImage())
    await vi.advanceTimersByTimeAsync(60_000)
    // Both were on their way before the first answer. Neither is sent again.
    expect(upload).toHaveBeenCalledTimes(2)
    expect(dependencies.assets.reportStorage).toHaveBeenCalledWith("full")
    expect(getQueue()).toHaveLength(2)

    upload.mockResolvedValue({ ok: true, usedBytes: 1 })
    dependencies.storage.getDeletedImageIds = vi.fn(async () => ["removed"])
    engine.onStateChange(stateWithImage())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(getQueue()).toEqual([])
    engine.destroy()
  })

  it("warns once from 90% of the storage on", async () => {
    const report = async (usedBytes: number) => {
      const { dependencies } = setup()
      dependencies.assets.upload = vi.fn(async () => ({ ok: true, usedBytes }))
      const engine = await SyncEngine.createFromCache("user-1", dependencies)
      engine.onStateChange(stateWithImage())
      await engine.flushAndDestroy()
      return vi.mocked(dependencies.assets.reportStorage).mock.calls
    }
    expect(await report(0.9 * STORAGE_LIMIT_BYTES - 1)).toEqual([])
    expect(await report(0.9 * STORAGE_LIMIT_BYTES)).toEqual([["almost_full"]])
  })

  it("does not replace the full notice with the warning", async () => {
    vi.useFakeTimers()
    const { dependencies } = setup()
    // Both are on their way when the storage turns out to be full.
    const answer = async (delay: number, result: UploadResult) => {
      await new Promise((resolve) => setTimeout(resolve, delay))
      return result
    }
    dependencies.assets.upload = vi
      .fn(() => answer(60, { ok: true, usedBytes: 0.95 * STORAGE_LIMIT_BYTES }))
      .mockImplementationOnce(() =>
        answer(30, { ok: false, reason: "storage_full" })
      )
    const engine = await SyncEngine.create("user-1", dependencies)
    engine.onStateChange(stateWithImage())
    await vi.advanceTimersByTimeAsync(60_000)
    expect(dependencies.assets.upload).toHaveBeenCalledTimes(2)
    expect(vi.mocked(dependencies.assets.reportStorage).mock.calls).toEqual([
      ["full"],
    ])
    engine.destroy()
  })

  it("resumes uploads when the connection returns", async () => {
    const { dependencies, getQueue } = setup()
    dependencies.assets.upload = vi.fn(async () => ({ ok: false }))
    const engine = await SyncEngine.create("user-1", dependencies)
    // Let the first attempt fail before the connection drops.
    await new Promise((resolve) => setTimeout(resolve, 0))
    window.dispatchEvent(new Event("offline"))
    dependencies.assets.upload = vi.fn(async () => ({ ok: true }))
    dependencies.storage.getPendingSnapshot = vi.fn(async () => null)
    window.dispatchEvent(new Event("online"))
    await vi.waitFor(() => expect(getQueue()).toEqual([]))
    engine.destroy()
  })

  it("forgets old uploads, except images on the board or in unsaved edits", async () => {
    const { dependencies } = setup()
    const unsaved = stateWithImage()
    unsaved.images[0] = {
      ...unsaved.images[0],
      imageId: "unsaved",
      thumbId: undefined,
    }
    dependencies.storage.getPendingSnapshot = vi.fn(async () => unsaved)
    const drop = vi.fn(async () => {})
    dependencies.storage.dropQueuedAssetsBefore = drop
    const engine = await SyncEngine.create("user-1", dependencies)
    await vi.waitFor(() =>
      expect(drop).toHaveBeenCalledWith(
        "user-1",
        expect.any(Number),
        new Set(["original", "preview", "unsaved"])
      )
    )
    engine.destroy()
  })

  it("queues a re-upload only for images this device still holds", async () => {
    const { dependencies } = setup()
    dependencies.storage.getImageBlob = vi.fn(async (id) =>
      id === "held" ? new Blob(["x"], { type: "image/png" }) : undefined
    )
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    await engine.reuploadAssets(["held", "gone"])
    expect(dependencies.storage.enqueueAssets).toHaveBeenCalledWith("user-1", [
      expect.objectContaining({ imageId: "held", mime: "image/png" }),
    ])
    engine.destroy()
  })

  it("does not upload images the board no longer has", async () => {
    const { dependencies, log, getQueue } = setup()
    const engine = await SyncEngine.createFromCache("user-1", dependencies)
    engine.onStateChange(createEmptyState())

    expect(await engine.flushAndDestroy()).toBe(true)
    expect(log).toEqual(["save"])
    expect(getQueue()).toHaveLength(2)
  })
})
