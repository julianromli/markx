import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { ComponentProps } from "react"

import { floatingSurface } from "@/components/markx/floating-surface"
import type { ImageViewer as ImageViewerComponent } from "@/components/markx/image-viewer"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

type Viewer = typeof ImageViewerComponent

/** After the board has painted and its first images are in. */
const PRELOAD_DELAY_MS = 2000

let loaded: Viewer | null = null

async function loadViewer(): Promise<Viewer> {
  loaded ??= (await import("@/components/markx/image-viewer")).ImageViewer
  return loaded
}

/**
 * The image viewer in its own chunk, so the board does not wait for it.
 * Fetched shortly after the board shows, which keeps the first open instant.
 */
export function ImageViewer(props: ComponentProps<Viewer>) {
  const { image, onClose } = props
  const [Viewer, setViewer] = useState(() => loaded)
  const wanted = image !== null && !Viewer

  // Callers pass a new function on every render; it must not restart a load.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    const timer = setTimeout(() => {
      // Only a head start: opening an image tries again and reports.
      loadViewer().then(
        (viewer) => setViewer(() => viewer),
        () => undefined
      )
    }, PRELOAD_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    loadViewer().then(
      (viewer) => setViewer(() => viewer),
      () => {
        // The image went away meanwhile; do not close the one opened since.
        if (cancelled) return
        toast("Could not open the image. Check your connection.")
        onCloseRef.current()
      }
    )
    return () => {
      cancelled = true
    }
  }, [wanted])

  if (Viewer) return <Viewer {...props} />
  if (!wanted) return null
  return (
    <div
      role="status"
      aria-label="Opening image"
      className={cn(
        "fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 animate-in p-3 fade-in",
        floatingSurface
      )}
    >
      <Spinner />
    </div>
  )
}
