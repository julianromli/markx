/**
 * The zoom percent shown in the header. It changes many times per second
 * during a pinch, so only the control that displays it subscribes; keeping it
 * in workspace state re-rendered the whole app shell on every step.
 */
export type ZoomStore = {
  get: () => number
  set: (percent: number) => void
  subscribe: (listener: () => void) => () => void
}

/** What the server renders. Phones correct it right after hydration. */
export const DEFAULT_ZOOM_PERCENT = 85

export function createZoomStore(initial: number): ZoomStore {
  let percent = initial
  const listeners = new Set<() => void>()
  return {
    get: () => percent,
    set(next) {
      if (next === percent) return
      percent = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
