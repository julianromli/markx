import type { ComponentProps } from "react"

import type { ImageViewer as ImageViewerComponent } from "@/components/markx/image-viewer"
import {
  OpeningViewer,
  useViewerChunk,
  viewerChunk,
} from "@/components/markx/use-viewer-chunk"

type Props = ComponentProps<typeof ImageViewerComponent>

/** After the board has painted and its first images are in. */
const PRELOAD_DELAY_MS = 2000

const chunk = viewerChunk<Props>(() =>
  import("@/components/markx/image-viewer").then((m) => m.ImageViewer)
)

/** The image viewer, fetched shortly after the board shows. */
export function ImageViewer(props: Props) {
  const open = props.image !== null
  const Viewer = useViewerChunk(chunk, {
    open,
    kind: "image",
    onClose: props.onClose,
    preloadAfterMs: PRELOAD_DELAY_MS,
  })
  if (Viewer) return <Viewer {...props} />
  return open ? <OpeningViewer label="Opening image" /> : null
}
