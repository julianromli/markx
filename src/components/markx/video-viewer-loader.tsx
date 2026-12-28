import type { ComponentProps } from "react"

import {
  OpeningViewer,
  useViewerChunk,
  viewerChunk,
} from "@/components/markx/use-viewer-chunk"
import type { VideoViewer as VideoViewerComponent } from "@/components/markx/video-viewer"

type Props = ComponentProps<typeof VideoViewerComponent>

const chunk = viewerChunk<Props>(() =>
  import("@/components/markx/video-viewer").then((m) => m.VideoViewer)
)

/** The video viewer and its player skin, fetched when a video is opened. */
export function VideoViewer(props: Props) {
  const open = props.video !== null
  const Viewer = useViewerChunk(chunk, {
    open,
    kind: "video",
    onClose: props.onClose,
  })
  if (Viewer) return <Viewer {...props} />
  return open ? <OpeningViewer label="Opening video" /> : null
}
