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
import {
  getCachedImageUrl,
  retainImageUrl,
  sharedAssetUrl,
} from "@/lib/markx/image-urls"
import { resolvePreviewUrl } from "@/lib/markx/images"
import { cn } from "@/lib/utils"
import type { BoardImage } from "@/lib/markx/types"

type ImageCardProps = {
  image: BoardImage
  selected?: boolean
  className?: string
}

type PreviewUrl = {
  /** `null` once the image is known to be missing, `undefined` meanwhile. */
  url: string | null | undefined
  /** For the `<img>`: move on to the next candidate, or to `null`. */
  onError: () => void
}

export function usePreviewUrl({
  imageId,
  thumbId,
}: Pick<BoardImage, "imageId" | "thumbId">): PreviewUrl {
  const source = useContext(ImageSourceContext)
  const assetId = thumbId ?? imageId
  const [failedUrls, setFailedUrls] = useState<readonly string[]>([])
  const [resolved, setResolved] = useState<{
    assetId: string
    url: string | null
  } | null>(null)

  // A link serves plain URLs, so a missing preview only shows up as a failed
  // `<img>`; the original is the next candidate. A cached object URL renders
  // in the first paint, with no placeholder in between.
  const ready =
    source.kind === "link"
      ? ([assetId, imageId]
          .map((id) => sharedAssetUrl(source.token, id))
          .find((candidate) => !failedUrls.includes(candidate)) ?? null)
      : getCachedImageUrl(assetId)
  const pending = ready === undefined

  useEffect(() => {
    const releases = [assetId, imageId].map(retainImageUrl)
    return () => {
      for (const release of releases) release()
    }
  }, [assetId, imageId])

  useEffect(() => {
    if (!pending) return
    let cancelled = false
    void resolvePreviewUrl({ imageId, thumbId }, source).then((url) => {
      if (!cancelled) setResolved({ assetId, url: url ?? null })
    })
    return () => {
      cancelled = true
    }
  }, [assetId, imageId, pending, source, thumbId])

  const url = pending
    ? resolved?.assetId === assetId
      ? resolved.url
      : undefined
    : ready
  return {
    url: url && failedUrls.includes(url) ? null : url,
    onError: () => {
      if (url) setFailedUrls((failed) => [...failed, url])
    },
  }
}

export function ImageCard({ image, selected, className }: ImageCardProps) {
  const { url, onError } = usePreviewUrl(image)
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
          onError={onError}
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
