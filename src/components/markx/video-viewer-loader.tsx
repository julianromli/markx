import { Suspense, lazy } from "react"
import type { ComponentProps } from "react"

import type { VideoViewer as VideoViewerComponent } from "@/components/markx/video-viewer"

const Viewer = lazy(() =>
  import("@/components/markx/video-viewer").then((m) => ({
    default: m.VideoViewer,
  }))
)

/** The video viewer and its player skin in their own chunk. */
export function VideoViewer(
  props: ComponentProps<typeof VideoViewerComponent> & {
    /** Load the code; true from the first open on, so closing can animate. */
    everOpened: boolean
  }
) {
  const { everOpened, ...viewer } = props
  if (!everOpened) return null
  return (
    <Suspense fallback={null}>
      <Viewer {...viewer} />
    </Suspense>
  )
}
