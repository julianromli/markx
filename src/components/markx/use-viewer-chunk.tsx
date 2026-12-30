import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { ComponentType } from "react"

import { floatingSurface } from "@/components/markx/floating-surface"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/** Remembers a component once it has loaded; a failed load can be retried. */
export function viewerChunk<TProps>(
  load: () => Promise<ComponentType<TProps>>
) {
  let loaded: ComponentType<TProps> | null = null
  return {
    current: () => loaded,
    load: async () => {
      loaded ??= await load()
      return loaded
    },
  }
}

/**
 * A viewer in its own chunk, so the board does not wait for it. Null until it
 * has loaded. Reports a failed load and calls `onClose`, so opening the item
 * again tries again.
 */
export function useViewerChunk<TProps>(
  chunk: ReturnType<typeof viewerChunk<TProps>>,
  {
    open,
    kind,
    onClose,
    preloadAfterMs,
  }: {
    open: boolean
    kind: "image" | "video"
    onClose: () => void
    /** Load this long after mounting, which keeps the first open instant. */
    preloadAfterMs?: number
  }
): ComponentType<TProps> | null {
  const [Viewer, setViewer] = useState(() => chunk.current())
  const wanted = open && !Viewer

  // Callers pass a new function on every render; it must not restart a load.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (preloadAfterMs === undefined) return
    const timer = setTimeout(() => {
      // Only a head start: opening an item tries again and reports.
      chunk.load().then(
        (viewer) => setViewer(() => viewer),
        () => undefined
      )
    }, preloadAfterMs)
    return () => clearTimeout(timer)
  }, [chunk, preloadAfterMs])

  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    chunk.load().then(
      (viewer) => setViewer(() => viewer),
      () => {
        // The item went away meanwhile; do not close the one opened since.
        if (cancelled) return
        toast(`Couldn't open the ${kind}. Check your connection and try again.`)
        onCloseRef.current()
      }
    )
    return () => {
      cancelled = true
    }
  }, [chunk, kind, wanted])

  return Viewer
}

export function OpeningViewer({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        "fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 animate-in p-3 fade-in",
        floatingSurface
      )}
    >
      <Spinner />
    </div>
  )
}
