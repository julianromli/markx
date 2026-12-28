import type { Camera } from "./geometry"

export type BoardView = {
  camera: Camera
  /** Size of the visible board, in CSS px. */
  size: { width: number; height: number }
}

/**
 * What the board shows right now, for chrome that follows the camera (the
 * minimap). It changes every frame of a pan, so listeners should draw from it
 * directly instead of putting it in React state.
 */
export type BoardViewStore = {
  /** Null until a board has mounted. */
  get: () => BoardView | null
  set: (view: BoardView) => void
  subscribe: (listener: () => void) => () => void
}

export function createBoardViewStore(): BoardViewStore {
  let view: BoardView | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => view,
    set(next) {
      view = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
