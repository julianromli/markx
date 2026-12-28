import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { threeWayMergeWorkspaceStates } from "@/lib/markx/merge-workspace"
import { SharedBoardSyncEngine } from "@/lib/markx/shared-board-sync"
import type { SharedBoardSaveResult } from "@/lib/markx/shared-board"
import { SYNC_STATE_DEBOUNCE_MS } from "@/lib/markx/sync-timings"
import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"

const DEBOUNCE = SYNC_STATE_DEBOUNCE_MS

function makeSave(
  impl: (input: {
    boardId: string
    state: MarkxState
    baseState: MarkxState
    baseVersion: number
    deletedImageIds: string[]
  }) => Promise<SharedBoardSaveResult>
) {
  return vi.fn(impl)
}

function stateWithNote(id: string): MarkxState {
  return {
    ...createEmptyState(),
    notes: [
      {
        id,
        folderId: "f1",
        content: id,
        color: "yellow",
        font: "sans",
        fontSize: "m",
        x: 0,
        y: 0,
        z: 1,
      },
    ],
  }
}

describe("SharedBoardSyncEngine", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("debounces and pushes an optimistic save, advancing the cloud version", async () => {
    const save = makeSave(async (input) => ({
      ok: true,
      version: input.baseVersion + 1,
      updatedAt: new Date().toISOString(),
      state: input.state,
    }))
    const engine = new SharedBoardSyncEngine("board-1", createEmptyState(), 3, {
      save,
    })
    const next = stateWithNote("n1")
    engine.onStateChange(next)
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(DEBOUNCE)
    await vi.waitFor(() => expect(engine.getStatus()).toBe("saved"))
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0].baseVersion).toBe(3)
    expect(engine.getLoadedState()).toEqual(next)
  })

  it("adopts server-merged state without showing a conflict", async () => {
    const local = stateWithNote("local-note")
    const merged: MarkxState = {
      ...createEmptyState(),
      notes: [...stateWithNote("cloud-note").notes, ...local.notes],
    }
    const save = makeSave(async () => ({
      ok: true,
      version: 5,
      updatedAt: new Date().toISOString(),
      state: merged,
    }))
    const engine = new SharedBoardSyncEngine("board-1", createEmptyState(), 1, {
      save,
    })
    let authoritative: MarkxState | undefined
    engine.subscribe((_status, state) => {
      if (state) authoritative = state
    })

    engine.onStateChange(local)
    vi.advanceTimersByTime(DEBOUNCE)
    await vi.waitFor(() => expect(engine.getStatus()).toBe("saved"))

    expect(authoritative?.notes.map((note) => note.id)).toEqual([
      "cloud-note",
      "local-note",
    ])
  })

  /** A server that merges like the real one, with one save held open. */
  function createServer(state: MarkxState) {
    const server = { state, version: 1, during: null as null | (() => void) }
    const save = makeSave(async (input) => {
      await Promise.resolve()
      server.during?.()
      server.during = null
      server.state = threeWayMergeWorkspaceStates(
        input.baseState,
        input.state,
        server.state
      )
      server.version += 1
      return {
        ok: true,
        version: server.version,
        updatedAt: "",
        state: structuredClone(server.state),
      }
    })
    const engine = new SharedBoardSyncEngine("board-1", state, 1, { save })
    const settle = () => vi.advanceTimersByTimeAsync(DEBOUNCE * 5)
    return { server, save, engine, settle }
  }

  const twoNotes = (): MarkxState => ({
    ...createEmptyState(),
    notes: [...stateWithNote("a").notes, ...stateWithNote("b").notes],
  })
  const moved = (state: MarkxState, id: string, x: number): MarkxState => ({
    ...state,
    notes: state.notes.map((n) => (n.id === id ? { ...n, x } : n)),
  })
  const positions = (state: MarkxState) =>
    Object.fromEntries(state.notes.map((n) => [n.id, n.x]))

  it("keeps moves and deletes made here and by others", async () => {
    const { server, engine, settle } = createServer(twoNotes())
    server.state = {
      ...server.state,
      notes: [server.state.notes[0], ...stateWithNote("theirs").notes],
    }
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    await settle()
    expect(positions(engine.getLoadedState())).toEqual({ a: 500, theirs: 0 })
    expect(server.state).toEqual(engine.getLoadedState())
  })

  it("keeps edits and deletes made while a save is on its way", async () => {
    const { server, save, engine, settle } = createServer(twoNotes())
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    server.during = () => {
      const now = moved(engine.getLoadedState(), "a", 700)
      engine.onStateChange({
        ...now,
        notes: now.notes.filter((n) => n.id !== "b"),
      })
      server.state = {
        ...server.state,
        notes: [...server.state.notes, ...stateWithNote("theirs").notes],
      }
    }
    await settle()
    expect(positions(engine.getLoadedState())).toEqual({ a: 700, theirs: 0 })
    expect(server.state).toEqual(engine.getLoadedState())
    expect(save).toHaveBeenCalledTimes(2)
  })

  it("only saves on close when there is something to save", async () => {
    const idle = createServer(twoNotes())
    await idle.engine.flushAndDestroy()
    expect(idle.save).not.toHaveBeenCalled()

    const { server, engine, settle } = createServer(twoNotes())
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    server.during = () => {
      engine.onStateChange(moved(engine.getLoadedState(), "b", 900))
      void engine.flushAndDestroy()
    }
    await settle()
    expect(positions(server.state)).toEqual({ a: 500, b: 900 })
  })

  it("waits until it is online to send an edit made during a save", async () => {
    const { server, save, engine, settle } = createServer(twoNotes())
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    server.during = () => {
      engine.onStateChange(moved(engine.getLoadedState(), "b", 900))
      window.dispatchEvent(new Event("offline"))
    }
    await settle()
    expect(save).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event("online"))
    await settle()
    expect(positions(server.state)).toEqual({ a: 500, b: 900 })
  })

  it("sends edits after reconnecting when the board was closed offline", async () => {
    const { server, save, engine, settle } = createServer(twoNotes())
    window.dispatchEvent(new Event("offline"))
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    void engine.flushAndDestroy()
    await settle()
    expect(save).not.toHaveBeenCalled()

    // The first try after reconnecting can still fail.
    save.mockRejectedValueOnce(new Error("network"))
    window.dispatchEvent(new Event("online"))
    await settle()
    window.dispatchEvent(new Event("online"))
    await settle()
    expect(positions(server.state)).toEqual({ a: 500, b: 0 })

    // Now it is really gone.
    window.dispatchEvent(new Event("online"))
    await settle()
    expect(save).toHaveBeenCalledTimes(2)
  })

  it("also waits when the connection drops while closing", async () => {
    const { server, save, engine, settle } = createServer(twoNotes())
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    server.during = () => {
      engine.onStateChange(moved(engine.getLoadedState(), "b", 900))
      window.dispatchEvent(new Event("offline"))
      void engine.flushAndDestroy()
    }
    await settle()
    expect(save).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event("online"))
    await settle()
    expect(positions(server.state)).toEqual({ a: 500, b: 900 })
  })

  it("sends the edit again after a failed save", async () => {
    const { server, save, engine, settle } = createServer(twoNotes())
    save.mockRejectedValueOnce(new Error("network"))
    engine.onStateChange(moved(engine.getLoadedState(), "a", 500))
    await settle()
    expect(engine.getStatus()).toBe("offline")
    window.dispatchEvent(new Event("online"))
    await settle()
    expect(engine.getStatus()).toBe("saved")
    expect(positions(server.state)).toEqual({ a: 500, b: 0 })
  })

  it("does not save while offline", async () => {
    const save = makeSave(async (input) => ({
      ok: true,
      version: 2,
      updatedAt: new Date().toISOString(),
      state: input.state,
    }))
    const engine = new SharedBoardSyncEngine("board-1", createEmptyState(), 1, {
      save,
    })
    window.dispatchEvent(new Event("offline"))
    expect(engine.getStatus()).toBe("offline")
    engine.onStateChange(createEmptyState())
    vi.advanceTimersByTime(DEBOUNCE)
    expect(save).not.toHaveBeenCalled()
  })
})
