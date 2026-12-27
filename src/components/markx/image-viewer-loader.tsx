import { useEffect, useState } from "react"
import { toast } from "sonner"
import type { ComponentProps } from "react"

import type { ImageViewer as ImageViewerComponent } from "@/components/markx/image-viewer"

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

  useEffect(() => {
    if (Viewer) return
    const load = () => loadViewer().then((viewer) => setViewer(() => viewer))
    if (image) {
      load().catch(() => {
        toast("Could not open the image. Check your connection.")
        onClose()
      })
      return
    }
    const timer = setTimeout(() => {
      // Only a head start: opening an image tries again and reports.
      load().catch(() => undefined)
    }, PRELOAD_DELAY_MS)
    return () => clearTimeout(timer)
  }, [Viewer, image, onClose])

  return Viewer ? <Viewer {...props} /> : null
}
