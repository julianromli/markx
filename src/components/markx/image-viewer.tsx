import { useContext, useEffect, useRef, useState } from "react"
import * as Lightbox from "@ramka/react/lightbox"
import { CopySimpleIcon } from "@phosphor-icons/react/dist/csr/CopySimple"
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple"
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus"
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import type {
  ComponentProps,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react"

import { floatingSurface } from "@/components/markx/floating-surface"
import { copyImage, downloadImage } from "@/components/markx/image-actions"
import { usePreviewUrl } from "@/components/markx/image-card"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { Button } from "@/components/ui/button"
import { useReserveBottomChrome } from "@/hooks/use-reserve-bottom-chrome"
import { DRAG_THRESHOLD } from "@/lib/markx/geometry"
import { viewerZoom } from "@/lib/markx/image-zoom"
import { resolveImageBlob } from "@/lib/markx/images"
import type { ImageSource } from "@/lib/markx/images"
import { cn } from "@/lib/utils"
import type { BoardImage } from "@/lib/markx/types"

type ImageViewerProps = {
  /** The image to show; null closes the viewer. */
  image: BoardImage | null
  onClose: () => void
  finalFocus?: ComponentProps<typeof Lightbox.Root>["finalFocus"]
}

/**
 * Full-screen, full-resolution view of one image with copy and download.
 * Pinch, double-tap, Ctrl/Cmd + wheel, and + / - zoom; a drag pans, and a
 * vertical pull at rest closes.
 */
export function ImageViewer({ image, onClose, finalFocus }: ImageViewerProps) {
  // Keep the last image while the viewer fades out.
  const [shown, setShown] = useState(image)
  if (image && image !== shown) setShown(image)

  return (
    <Lightbox.Root
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      finalFocus={finalFocus}
      // The board pans and zooms under the viewer, so there is no steady
      // thumbnail to morph from.
      viewTransition={false}
    >
      <Lightbox.Portal>
        <Lightbox.Backdrop className="image-viewer-backdrop fixed inset-0 z-50 bg-black/60 supports-backdrop-filter:backdrop-blur-sm" />
        <Lightbox.Content
          data-slot="image-viewer"
          aria-label="Image"
          className="image-viewer-content fixed inset-0 z-50 outline-none"
        >
          {shown ? (
            <ViewerContent key={shown.id} image={shown} onClose={onClose} />
          ) : null}
        </Lightbox.Content>
      </Lightbox.Portal>
    </Lightbox.Root>
  )
}

/** Object URL of the decoded original; null when it cannot be loaded. */
function useOriginalUrl(
  image: BoardImage,
  source: ImageSource
): string | null | undefined {
  const [url, setUrl] = useState<string | null>()

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const cancelled = () => signal.aborted
    void (async () => {
      const blob = await resolveImageBlob(image.imageId, source).catch(
        () => undefined
      )
      if (cancelled()) return
      if (!blob) {
        setUrl(null)
        return
      }
      const objectUrl = URL.createObjectURL(blob)
      const revoke = () => URL.revokeObjectURL(objectUrl)
      signal.addEventListener("abort", revoke)
      // Decode first, so the swap from the preview happens in one frame.
      const img = new Image()
      img.src = objectUrl
      await img.decode().catch(() => undefined)
      if (cancelled()) return
      // decode() can also reject for very large images that still render, so
      // go by whether the file loaded. If not, the preview stays up.
      const readable = img.naturalWidth > 0
      if (!readable) revoke()
      setUrl(readable ? objectUrl : null)
    })()
    return () => controller.abort()
    // Only the asset matters: moving the card must not reload the original.
  }, [image.imageId, source])

  return url
}

/** Close on a tap beside the image, but not after a drag that ends there. */
function useTapOutsideMedia(onTap: () => void) {
  const pressRef = useRef<{ x: number; y: number } | null>(null)
  const isOutside = (target: EventTarget) =>
    target instanceof Element && !target.closest("[data-ramka-media]")
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      pressRef.current =
        e.isPrimary && isOutside(e.target)
          ? { x: e.clientX, y: e.clientY }
          : null
    },
    onClick: (e: ReactMouseEvent) => {
      const press = pressRef.current
      pressRef.current = null
      if (!press || !isOutside(e.target)) return
      const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y)
      if (moved < DRAG_THRESHOLD) onTap()
    },
  }
}

function ViewerContent({
  image,
  onClose,
}: {
  image: BoardImage
  onClose: () => void
}) {
  const source = useContext(ImageSourceContext)
  const preview = usePreviewUrl(image)
  const originalUrl = useOriginalUrl(image, source)
  const [copying, setCopying] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  useReserveBottomChrome(toolbarRef)
  const { naturalWidth, naturalHeight } = image

  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = stageRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setStage({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const zoom = viewerZoom({ width: naturalWidth, height: naturalHeight }, stage)
  const tapOutside = useTapOutsideMedia(onClose)

  return (
    <>
      <div
        ref={stageRef}
        className="size-full px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[calc(4.5rem+max(1rem,env(safe-area-inset-bottom)))]"
      >
        <Lightbox.Item index={0} itemId={image.id} aria-label="Image">
          <Lightbox.Zoom
            maxZoom={zoom.max}
            zoomStep={zoom.step}
            {...tapOutside}
          >
            <Lightbox.Media
              width={naturalWidth}
              height={naturalHeight}
              // Never upscale a small image at rest.
              style={{ maxWidth: naturalWidth }}
              className="cursor-zoom-in overflow-hidden rounded-lg bg-white shadow-xl *:[grid-area:1/1]"
            >
              {preview.url ? (
                <img
                  src={preview.url}
                  alt=""
                  onError={preview.onError}
                  draggable={false}
                />
              ) : null}
              {originalUrl ? (
                <img
                  src={originalUrl}
                  alt=""
                  data-original
                  className="bg-white"
                  draggable={false}
                />
              ) : null}
            </Lightbox.Media>
          </Lightbox.Zoom>
        </Lightbox.Item>
      </div>

      <div
        ref={toolbarRef}
        className={cn(
          "image-viewer-toolbar fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 flex w-max -translate-x-1/2 items-center gap-1 p-1",
          floatingSurface
        )}
      >
        {originalUrl === null ? (
          <span className="px-2 text-[13px] text-ink-muted" role="status">
            Full resolution isn’t available yet
          </span>
        ) : (
          <>
            <Button
              variant="ghost"
              className="pointer-coarse:h-11"
              loading={copying}
              onClick={() => {
                setCopying(true)
                void copyImage(image, source).finally(() => setCopying(false))
              }}
            >
              <CopySimpleIcon weight="regular" />
              Copy
            </Button>
            <Button
              variant="ghost"
              className="pointer-coarse:h-11"
              onClick={() => void downloadImage(image, source)}
            >
              <DownloadSimpleIcon weight="regular" />
              Download
            </Button>
          </>
        )}
        {/* Touch has pinch and double-tap; a plain mouse has neither. */}
        <Lightbox.ZoomOut
          aria-label="Zoom out"
          render={
            <Button
              variant="ghost"
              size="icon"
              className="pointer-coarse:hidden"
            />
          }
        >
          <MinusIcon weight="regular" />
        </Lightbox.ZoomOut>
        <Lightbox.ZoomIn
          aria-label="Zoom in"
          render={
            <Button
              variant="ghost"
              size="icon"
              className="pointer-coarse:hidden"
            />
          }
        >
          <PlusIcon weight="regular" />
        </Lightbox.ZoomIn>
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
