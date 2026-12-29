// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createEmptyState } from "@/lib/markx/seed"
import { cloneState } from "@/lib/markx/state"
import { createMarkxStore } from "@/lib/markx/store"
import { SyncEngine } from "@/lib/markx/sync"
import type { SyncEngineDependencies } from "@/lib/markx/sync"
import type { PendingBase } from "@/lib/markx/storage"
import { attachEngineAndPaint } from "@/lib/markx/sync-lifecycle"
import type { MarkxState, Note } from "@/lib/markx/types"

/** Real stores and sync engines against one versioned cloud workspace. */

const note = (id: string, fields: Partial<Note> = {}): Note => ({
  id,
  folderId: null,
  content: "",
  color: "yellow",
  font: "sans",
  fontSize: "m",
  x: 0,
  y: 0,
  z: 1,
  ...fields,
})

function createCloud(...notes: Note[]) {
  const cloud = {
    version: 1,
    state: { ...createEmptyState(), notes },
    /** Runs after a save arrived and before it is answered. */
    beforeSave: null as null | (() => void | Promise<void>),
    /** Another writer, such as the extension. */
    write(change: (state: MarkxState) => Partial<MarkxState>) {
      cloud.state = { ...cloud.state, ...change(cloud.state) }
      cloud.version += 1
    },
    addNote: (id: string) =>
      cloud.write((state) => ({ notes: [...state.notes, note(id)] })),
  }
  return cloud
}

const stops: Array<() => void> = []

async function openDevice(
  cloud: ReturnType<typeof createCloud>,
  { firstVisit = false } = {}
) {
  // What this device kept from its last visit.
  let cached = firstVisit ? null : cloneState(cloud.state)
  let version = firstVisit ? 0 : cloud.version
  let pending: { state: MarkxState; base: PendingBase | null } | null = null
  const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 10))
  const loads = vi.fn()
  const dependencies = {
    workspace: {
      load: async () => {
        loads()
        const { state, version: at } = cloud
        await slow()
        return {
          id: "w",
          userId: "u",
          state: cloneState(state),
          version: at,
          updatedAt: "",
        }
      },
      getVersion: async () => cloud.version,
      save: async (input: { state: MarkxState; baseVersion: number }) => {
        await slow()
        await cloud.beforeSave?.()
        if (input.baseVersion !== cloud.version) {
          return {
            ok: false,
            reason: "conflict",
            cloudVersion: cloud.version,
            cloudState: cloneState(cloud.state),
            cloudUpdatedAt: "",
          }
        }
        cloud.state = cloneState(input.state)
        cloud.version += 1
        const saved = { ok: true, version: cloud.version, updatedAt: "" }
        await slow()
        return { ...saved, state: input.state }
      },
    },
    assets: {
      reportStorage: vi.fn(),
      upload: async () => ({ ok: true }),
      fetch: async () => undefined,
    },
    storage: {
      loadUserState: async () => cached,
      saveUserState: async (_user: string, state: MarkxState) => {
        await slow()
        cached = state
      },
      getCloudVersion: async () => version,
      setCloudVersion: async (_user: string, next: number) => {
        await slow()
        version = next
      },
      isGuestImported: async () => true,
      getPendingSnapshot: async () => pending?.state ?? null,
      getPendingEdits: async () => pending,
      setPendingSnapshot: async (
        _user: string,
        state: MarkxState | null,
        base?: PendingBase | null
      ) => {
        pending = state && { state, base: base ?? null }
      },
      addDeletedImageIds: async () => [],
      getDeletedImageIds: async () => [],
      clearDeletedImageIds: async () => {},
      getAssetQueue: async () => [],
      dropQueuedAssetsBefore: async () => {},
    },
  } as unknown as SyncEngineDependencies

  const store = createMarkxStore({
    storage: {
      load: async () => createEmptyState(),
      save: async () => {},
    },
    enrich: async () => ({ title: "Fetched title" }),
    sweepOrphanImages: async () => {},
  })
  const engine = await SyncEngine.createFromCache("u", dependencies)
  await attachEngineAndPaint(store, engine, async () => {})
  stops.push(() => engine.destroy())
  return {
    store,
    engine,
    loads,
    actions: store.actions,
    note: (id: string) => store.getState().notes.find((n) => n.id === id),
    noteIds: () =>
      store
        .getState()
        .notes.map((n) => n.id)
        .sort(),
  }
}

const settle = () => vi.advanceTimersByTimeAsync(5000)
const move = (id: string, x: number) => [{ id, x, y: 0 }]

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function open(...args: Parameters<typeof openDevice>) {
  const device = openDevice(...args)
  await vi.advanceTimersByTimeAsync(0)
  return device
}

describe("changes made on another device", () => {
  it("show up on their own, and only load when there are any", async () => {
    const cloud = createCloud(note("a"))
    const phone = await open(cloud)
    void phone.engine.pullRemoteChanges()
    await settle()
    expect(phone.loads).not.toHaveBeenCalled()

    cloud.addNote("b")
    document.dispatchEvent(new Event("visibilitychange"))
    await settle()
    expect(phone.noteIds()).toEqual(["a", "b"])
    expect(phone.loads).toHaveBeenCalledTimes(1)
  })

  it("keep the undo history, which never takes them back", async () => {
    const cloud = createCloud(note("a"), note("theirs"))
    const phone = await open(cloud)
    phone.actions.updatePositions(move("a", 50))
    await settle()

    cloud.write((state) => ({
      notes: [
        ...state.notes.map((n) => (n.id === "theirs" ? { ...n, x: 70 } : n)),
        note("new"),
      ],
    }))
    void phone.engine.pullRemoteChanges()
    await settle()

    phone.actions.undo()
    await settle()
    expect(phone.note("a")?.x).toBe(0)
    expect(phone.note("theirs")?.x).toBe(70)
    expect(phone.noteIds()).toEqual(["a", "new", "theirs"])
    expect(cloud.state.notes).toEqual(phone.store.getState().notes)
  })

  it("only replace the cards that changed", async () => {
    const cloud = createCloud(note("a"), note("b"))
    const phone = await open(cloud)
    const before = phone.note("a")
    cloud.write((state) => ({
      notes: state.notes.map((n) => (n.id === "b" ? { ...n, x: 9 } : n)),
    }))
    void phone.engine.pullRemoteChanges()
    await settle()
    expect(phone.note("b")?.x).toBe(9)
    expect(phone.note("a")).toBe(before)
  })

  it("wait until an open note editor closes", async () => {
    const cloud = createCloud(note("a"))
    const phone = await open(cloud)
    const editor = document.createElement("textarea")
    document.body.appendChild(editor)
    editor.focus()

    cloud.write(() => ({ notes: [note("a", { content: "theirs" })] }))
    void phone.engine.pullRemoteChanges()
    await settle()
    expect(phone.note("a")?.content).toBe("")

    editor.blur()
    await settle()
    expect(phone.note("a")?.content).toBe("theirs")
  })

  it("do not show a link as loading when another device is fetching it", async () => {
    const cloud = createCloud()
    const phone = await open(cloud)
    cloud.write(() => ({
      bookmarks: [
        {
          id: "b",
          folderId: "f",
          url: "https://example.com",
          title: "example.com",
          enrichStatus: "pending",
          x: 0,
          y: 0,
          z: 1,
        },
      ],
    }))
    void phone.engine.pullRemoteChanges()
    await settle()
    expect(phone.store.getState().bookmarks[0].enrichStatus).toBe("done")
  })

  it("keep link details this device has fetched but not saved", async () => {
    const cloud = createCloud()
    cloud.write(() => ({
      folders: [{ id: "f", name: "F", x: 0, y: 0, z: 1 }],
    }))
    const phone = await open(cloud)
    phone.actions.createBookmark("f", "https://example.com", 0, 0)
    await settle()
    expect(phone.store.getState().bookmarks[0].title).toBe("Fetched title")
    cloud.addNote("b")
    void phone.engine.pullRemoteChanges()
    await settle()
    expect(phone.noteIds()).toEqual(["b"])
    expect(phone.store.getState().bookmarks[0].title).toBe("Fetched title")
  })
})

describe("edits on two devices at once", () => {
  it("keeps a move here when something else was added there", async () => {
    const cloud = createCloud(note("a"))
    const phone = await open(cloud)
    cloud.addNote("b")
    phone.actions.updatePositions(move("a", 500))
    await settle()
    expect(phone.note("a")?.x).toBe(500)
    expect(phone.noteIds()).toEqual(["a", "b"])
    expect(cloud.state.notes).toEqual(phone.store.getState().notes)
  })

  it("combines a move and a text change of the same note", async () => {
    const cloud = createCloud(note("a"))
    const phone = await open(cloud)
    const laptop = await open(cloud)
    phone.actions.updatePositions(move("a", 500))
    laptop.actions.updateNoteContent("a", "written on the laptop")
    await settle()
    void phone.engine.pullRemoteChanges()
    void laptop.engine.pullRemoteChanges()
    await settle()
    const expected = { x: 500, content: "written on the laptop" }
    expect(phone.note("a")).toMatchObject(expected)
    expect(laptop.note("a")).toMatchObject(expected)
  })

  it("keeps an edit made while the merged board is being saved", async () => {
    const cloud = createCloud(note("a"), note("b"))
    const phone = await open(cloud)
    cloud.addNote("theirs")
    phone.actions.updatePositions(move("a", 500))
    let saves = 0
    cloud.beforeSave = () => {
      saves += 1
      if (saves === 2) phone.actions.updatePositions(move("b", 700))
    }
    await settle()
    expect(phone.note("a")?.x).toBe(500)
    expect(phone.note("b")?.x).toBe(700)
    expect(phone.noteIds()).toEqual(["a", "b", "theirs"])
    expect(cloud.state.notes).toEqual(phone.store.getState().notes)
  })

  it("does not overwrite a third writer that gets in between", async () => {
    const cloud = createCloud(note("a"))
    const phone = await open(cloud)
    cloud.addNote("second")
    phone.actions.updatePositions(move("a", 500))
    let saves = 0
    cloud.beforeSave = () => {
      saves += 1
      if (saves === 2) cloud.addNote("third")
    }
    await settle()
    expect(cloud.state.notes.map((n) => n.id).sort()).toEqual([
      "a",
      "second",
      "third",
    ])
    expect(cloud.state.notes.find((n) => n.id === "a")?.x).toBe(500)
    expect(phone.noteIds()).toEqual(["a", "second", "third"])
  })

  it("keeps an edit made at any moment of the first load", async () => {
    for (let at = 0; at <= 60; at += 5) {
      const cloud = createCloud(note("a"))
      const phone = await open(cloud, { firstVisit: true })
      void phone.engine.refreshFromCloud()
      await vi.advanceTimersByTimeAsync(at)
      const { id } = phone.actions.createNote(0, 0, null)
      await settle()
      expect([at, phone.noteIds()]).toEqual([at, ["a", id].sort()])
      expect([at, cloud.version]).toEqual([at, 2])
      expect(cloud.state.notes).toEqual(phone.store.getState().notes)
    }
  })

  it("saves once when the first load ends during a save", async () => {
    const cloud = createCloud(note("a"))
    const phone = await open(cloud, { firstVisit: true })
    const { id } = phone.actions.createNote(0, 0, null)
    let load: Promise<unknown> | undefined
    cloud.beforeSave = async () => {
      load ??= phone.engine.refreshFromCloud()
      await load
    }
    await settle()
    expect(load).toBeDefined()
    expect(phone.noteIds()).toEqual(["a", id].sort())
    expect(cloud.state.notes).toEqual(phone.store.getState().notes)
    expect(cloud.version).toBe(2)
  })

  it("keeps an edit made at any moment of a refresh", async () => {
    for (let at = 0; at <= 60; at += 5) {
      const cloud = createCloud(note("a"))
      const phone = await open(cloud)
      cloud.addNote("b")
      void phone.engine.pullRemoteChanges()
      await vi.advanceTimersByTimeAsync(at)
      phone.actions.updatePositions(move("a", 500))
      await settle()
      expect([at, phone.note("a")?.x, phone.noteIds()]).toEqual([
        at,
        500,
        ["a", "b"],
      ])
      expect(cloud.state.notes).toEqual(phone.store.getState().notes)
    }
  })
})
