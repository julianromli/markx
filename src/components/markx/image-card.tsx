import { useContext, useEffect, useState } from "react"
import { ImageBrokenIcon } from "@phosphor-icons/react/dist/csr/ImageBroken"

import {
  cardFrame,
  cardFrameSelected,
  cardMediaOutline,
} from "@/components/markx/card-frame"
import { ResizeHandle } from "@/components/markx/resize-handle"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { fitImageToWidth } from "@/lib/markx/geometry"
import { getCachedImageUrl, sharedAssetUrl } from "@/lib/markx/image-urls"
import { resolvePreviewUrl } from "@/lib/markx/images"
import { cn } from "@/lib/utils"
import type { BoardImage } from "@/lib/markx/types"

type ImageCardProps = {
  image: BoardImage
  selected?: boolean
  className?: string
}

/** Preview URL, `null` once it is known to be missing, `undefined` meanwhile. */
export function usePreviewUrl({
  imageId,
  thumbId,
}: Pick<BoardImage, "imageId" | "thumbId">): string | null | undefined {
  const source = useContext(ImageSourceContext)
  const assetId = thumbId ?? imageId
  // A cached URL renders in the first paint, with no placeholder in between.
  const ready =
    source.kind === "link"
      ? sharedAssetUrl(source.token, assetId)
      : getCachedImageUrl(assetId)
  const [resolved, setResolved] = useState<{
    assetId: string
    url: string | null
  } | null>(null)

  useEffect(() => {
    if (ready) return
    let cancelled = false
    void resolvePreviewUrl({ imageId, thumbId }, source)
      .catch(() => undefined)
      .then((url) => {
        if (!cancelled) setResolved({ assetId, url: url ?? null })
      })
    return () => {
      cancelled = true
    }
  }, [assetId, imageId, ready, source, thumbId])

  if (ready) return ready
  return resolved?.assetId === assetId ? resolved.url : undefined
}

export function ImageCard({ image, selected, className }: ImageCardProps) {
  const url = usePreviewUrl(image)
  const fitSize = fitImageToWidth(image.naturalWidth, image.naturalHeight)

  return (
    <div
      className={cn(
        "group relative overflow-hidden bg-white",
        cardFrame,
        selected && cardFrameSelected,
        className
      )}
      style={{
        width: image.width ?? fitSize.width,
        height: image.height ?? fitSize.height,
      }}
    >
      {url ? (
        <img
          src={url}
          alt=""
          // The card already has the image's ratio; `cover` only absorbs the
          // border's few pixels instead of leaving a sliver.
          className={cn(
            "image-preview-in size-full object-cover",
            cardMediaOutline
          )}
          draggable={false}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <div className="flex size-full items-center justify-center bg-black/5">
          {url === null ? (
            <ImageBrokenIcon
              className="size-6 text-black/35"
              aria-label="Image unavailable"
            />
          ) : (
            <div className="size-6 animate-pulse rounded-full border-2 border-black/15 border-t-black/40" />
          )}
        </div>
      )}

      <ResizeHandle selected={selected} />
    </div>
  )
}
