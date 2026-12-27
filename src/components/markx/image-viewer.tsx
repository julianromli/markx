import { useContext, useEffect, useRef, useState } from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { CopySimpleIcon } from "@phosphor-icons/react/dist/csr/CopySimple"
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"
import type { CSSProperties } from "react"

import { floatingSurface } from "@/components/markx/floating-surface"
import { copyImage, downloadImage } from "@/components/markx/image-actions"
import { usePreviewUrl } from "@/components/markx/image-card"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog"
import { useReserveBottomChrome } from "@/hooks/use-reserve-bottom-chrome"
import { resolveImageBlob } from "@/lib/markx/images"
import type { ImageSource } from "@/lib/markx/images"
import { cn } from "@/lib/utils"
import type { BoardImage } from "@/lib/markx/types"

type ImageViewerProps = {
  /** The image to show; null closes the viewer. */
  image: BoardImage | null
  onClose: () => void
  finalFocus?: DialogPrimitive.Popup.Props["finalFocus"]
}

/** Full-screen, full-resolution view of one image with copy and download. */
export function ImageViewer({ image, onClose, finalFocus }: ImageViewerProps) {
  // Keep the last image while the dialog fades out.
  const [shown, setShown] = useState(image)
  if (image && image !== shown) setShown(image)

  return (
    <Dialog
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogPortal>
        <DialogOverlay className="bg-black/60" />
        <DialogPrimitive.Popup
          data-slot="image-viewer"
          finalFocus={finalFocus}
          className="fixed inset-0 z-50 transition-opacity duration-200 ease-[var(--ease-out-strong)] outline-none data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          <DialogTitle className="sr-only">Image</DialogTitle>
          {shown ? <ViewerContent key={shown.id} image={shown} /> : null}
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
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

function ViewerContent({ image }: { image: BoardImage }) {
  const source = useContext(ImageSourceContext)
  const preview = usePreviewUrl(image)
  const originalUrl = useOriginalUrl(image, source)
  const [actualSize, setActualSize] = useState(false)
  const [copying, setCopying] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  useReserveBottomChrome(toolbarRef)
  const { naturalWidth, naturalHeight } = image

  const frameStyle: CSSProperties = {
    aspectRatio: `${naturalWidth} / ${naturalHeight}`,
    width: actualSize
      ? naturalWidth
      : `min(${naturalWidth}px, 100vw - 2rem, (100dvh - 7rem) * ${naturalWidth / naturalHeight})`,
  }

  return (
    <>
      <div className="flex size-full overflow-auto overscroll-contain px-4 pt-6 pb-22">
        <DialogClose
          aria-hidden
          tabIndex={-1}
          className="fixed inset-0 cursor-default"
        />
        <button
          type="button"
          aria-label={actualSize ? "Fit to screen" : "View actual size"}
          onClick={() => setActualSize((on) => !on)}
          style={frameStyle}
          className={cn(
            "relative m-auto shrink-0 overflow-hidden rounded-lg bg-white shadow-xl outline-none focus-visible:ring-2 focus-visible:ring-white/80",
            actualSize ? "cursor-zoom-out" : "cursor-zoom-in"
          )}
        >
          {preview.url ? (
            <img
              src={preview.url}
              alt=""
              onError={preview.onError}
              className="absolute inset-0 size-full"
              draggable={false}
            />
          ) : null}
          {originalUrl ? (
            <img
              src={originalUrl}
              alt=""
              data-original
              className="absolute inset-0 size-full bg-white"
              draggable={false}
            />
          ) : null}
        </button>
      </div>

      <div
        ref={toolbarRef}
        className={cn(
          "fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 flex w-max -translate-x-1/2 items-center gap-1 p-1",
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
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon"
              className="pointer-coarse:size-11"
              aria-label="Close"
            />
          }
        >
          <XIcon weight="regular" />
        </DialogClose>
      </div>
    </>
  )
}
