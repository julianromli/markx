import { useContext, useEffect, useRef, useState } from "react"
import * as Lightbox from "@ramka/react/lightbox"
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/csr/ArrowSquareOut"
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import { VideoPlayer, VideoSkin } from "@videojs/react/video"
import "@videojs/react/video/skin.css"
import { toast } from "sonner"
import type { CSSProperties, ComponentProps } from "react"

import { floatingSurface } from "@/components/markx/floating-surface"
import { usePreviewUrl } from "@/components/markx/image-card"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { LazyVideo } from "@/components/markx/lazy-video"
import { Button } from "@/components/ui/button"
import { useReserveBottomChrome } from "@/hooks/use-reserve-bottom-chrome"
import {
  downloadVideoFile,
  resolveClip,
  resolveOriginal,
} from "@/lib/markx/videos"
import type { PlaySource } from "@/lib/markx/videos"
import { cn } from "@/lib/utils"
import type { BoardImage } from "@/lib/markx/types"

/** The frame around the player rounds the corners. */
const skinStyle = {
  width: "100%",
  height: "100%",
  "--media-border-radius": "0px",
} as CSSProperties

type VideoViewerProps = {
  /** The video to show; null closes the viewer. */
  video: BoardImage | null
  onClose: () => void
  finalFocus?: ComponentProps<typeof Lightbox.Root>["finalFocus"]
}

/** Full-screen player for the original video, with sound and controls. */
export function VideoViewer({ video, onClose, finalFocus }: VideoViewerProps) {
  // Keep the last video while the viewer fades out.
  const [shown, setShown] = useState(video)
  if (video && video !== shown) setShown(video)

  return (
    <Lightbox.Root
      open={video !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      finalFocus={finalFocus}
      viewTransition={false}
    >
      <Lightbox.Portal>
        <Lightbox.Backdrop className="image-viewer-backdrop fixed inset-0 z-50 bg-black/60 supports-backdrop-filter:backdrop-blur-sm" />
        <Lightbox.Content
          data-slot="video-viewer"
          aria-label={shown?.title ?? "Video"}
          className="image-viewer-content fixed inset-0 z-50 outline-none"
        >
          {shown ? (
            <ViewerContent
              key={shown.id}
              video={shown}
              open={video !== null}
              onClose={onClose}
            />
          ) : null}
        </Lightbox.Content>
      </Lightbox.Portal>
    </Lightbox.Root>
  )
}

function ViewerContent({
  video,
  open,
  onClose,
}: {
  video: BoardImage
  open: boolean
  onClose: () => void
}) {
  const imageSource = useContext(ImageSourceContext)
  const still = usePreviewUrl(video)
  const [playSource, setPlaySource] = useState<PlaySource | null>()
  /** The original did not play, so this is the board's smaller copy. */
  const [reduced, setReduced] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  useReserveBottomChrome(toolbarRef)

  // The media does not change while it is open, only its position might.
  const videoRef = useRef(video)
  useEffect(() => {
    let cancelled = false
    void resolveOriginal(videoRef.current, imageSource).then((next) => {
      if (!cancelled) setPlaySource(next)
    })
    return () => {
      cancelled = true
    }
  }, [imageSource])

  // A phone's MOV may not play on another device; its clip always does. The
  // clip can still be in the making, so this also runs when it arrives.
  const [unplayable, setUnplayable] = useState(false)
  const missing = playSource === null
  const needsClip = (unplayable || missing) && !reduced
  const { clipId } = video
  useEffect(() => {
    if (!needsClip || !clipId) return
    let cancelled = false
    void resolveClip({ ...videoRef.current, clipId }, imageSource).then(
      (next) => {
        if (cancelled || !next?.isClip) return
        setReduced(true)
        setPlaySource(next)
      }
    )
    return () => {
      cancelled = true
    }
  }, [clipId, imageSource, needsClip])

  const ratio = video.naturalWidth / video.naturalHeight
  const poster = still.url ?? video.posterUrl

  return (
    <>
      <div
        className="flex size-full items-center justify-center px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[calc(4.5rem+max(1rem,env(safe-area-inset-bottom)))]"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
      >
        <div
          className="overflow-hidden rounded-lg bg-black shadow-xl"
          style={{
            aspectRatio: ratio,
            width: `min(100%, calc((100dvh - 7.5rem) * ${ratio}))`,
          }}
        >
          {/* Unmounted on close, so the sound does not outlive the fade. */}
          {open && playSource ? (
            <VideoPlayer title={video.title} poster={poster}>
              <VideoSkin style={skinStyle}>
                <LazyVideo
                  key={playSource.src}
                  src={playSource.src}
                  type={playSource.type}
                  autoPlay
                  loop
                  playsInline
                  preload="auto"
                  onError={() => setUnplayable(true)}
                />
              </VideoSkin>
            </VideoPlayer>
          ) : poster ? (
            <img src={poster} alt="" className="size-full object-contain" />
          ) : null}
        </div>
      </div>

      <div
        ref={toolbarRef}
        className={cn(
          "image-viewer-toolbar fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-1 p-1",
          floatingSurface
        )}
      >
        {reduced ? (
          <span className="px-2 text-[13px] text-ink-muted" role="status">
            Showing the compressed copy
          </span>
        ) : missing ? (
          <span className="px-2 text-[13px] text-ink-muted" role="status">
            This video isn’t available yet
          </span>
        ) : null}
        {video.videoUrl ? (
          <Button
            variant="ghost"
            className="pointer-coarse:h-11"
            onClick={() =>
              window.open(video.videoUrl, "_blank", "noopener,noreferrer")
            }
          >
            <ArrowSquareOutIcon weight="regular" />
            Open link
          </Button>
        ) : (
          <Button
            variant="ghost"
            className="pointer-coarse:h-11"
            loading={downloading}
            onClick={() => {
              setDownloading(true)
              void downloadVideoFile(video, imageSource)
                .catch(() =>
                  toast(
                    "Couldn't download the video. Check your connection and try again."
                  )
                )
                .finally(() => setDownloading(false))
            }}
          >
            <DownloadSimpleIcon weight="regular" />
            Download
          </Button>
        )}
        <Lightbox.Close
          aria-label="Close"
          render={
            <Button
              variant="ghost"
              size="icon"
              className="pointer-coarse:size-11"
            />
          }
        >
          <XIcon weight="regular" />
        </Lightbox.Close>
      </div>
    </>
  )
}
