import { setLastUserId } from "./storage"
import type { MarkxStore } from "./store"
import type { SyncEngine } from "./sync"

export async function attachEngineAndPaint(
  store: MarkxStore,
  engine: SyncEngine,
  persistLastUserId: (userId: string) => Promise<void> = setLastUserId
): Promise<void> {
  store.attachSync(engine)
  const loaded = engine.getLoadedState()
  if (loaded) {
    store.replaceState(loaded, { persist: false })
  }
  store.finishHydration()
  await persistLastUserId(engine.getUserId())
}

export function refreshEngineInBackground(
  store: MarkxStore,
  engine: SyncEngine,
  cancelled: () => boolean
): void {
  void (async () => {
    try {
      if (cancelled() || store.getSyncEngine() !== engine) return
      await engine.resendUnsentEdits()
      if (cancelled() || store.getSyncEngine() !== engine) return
      // The board was painted from this device's cache. Catch up quietly.
      await engine.pullRemoteChanges()
      if (cancelled() || store.getSyncEngine() !== engine) return
      console.info("[markx init] checked for remote changes")
    } catch (err) {
      console.error("[markx init] background refresh failed", err)
    }
  })()
}
