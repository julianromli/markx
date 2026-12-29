import { useContext, useEffect, useMemo, useRef, useState } from "react"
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
import { resolvePreview } from "@/lib/markx/images"
import type { ResolvedPreview } from "@/lib/markx/images"
import { isVideo } from "@/lib/markx/video"
import { ensureStill } from "@/lib/markx/videos"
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
  mime,
}: Pick<BoardImage, "imageId" | "thumbId"> &
  Partial<Pick<BoardImage, "mime">>): PreviewUrl {
  // The original of a video is large and no image.
  const fallbackId = mime && isVideo({ mime }) ? "" : imageId
  const source = useContext(ImageSourceContext)
  const [failedIds, setFailedIds] = useState<readonly string[]>([])
  const [resolved, setResolved] = useState<{
    candidates: readonly string[]
    preview: ResolvedPreview | null
  } | null>(null)

  /** The preview, then the original, without those that failed to render. */
  const candidates = useMemo(
    () =>
      [...new Set([thumbId ?? fallbackId, fallbackId])].filter(
        (id) => id !== "" && !failedIds.includes(id)
      ),
    [failedIds, fallbackId, thumbId]
  )
  const assetId = candidates.at(0)

  // Links serve plain URLs. A cached object URL renders in the first paint,
  // with no placeholder in between.
  const readyUrl =
    assetId === undefined
      ? undefined
      : source.kind === "link"
        ? // The link has no file added in this tab until the board is saved.
          (getCachedImageUrl(assetId) ?? sharedAssetUrl(source.token, assetId))
        : getCachedImageUrl(assetId)
  const pending = assetId !== undefined && readyUrl === undefined

  useEffect(() => {
    const releases = [thumbId ?? fallbackId, fallbackId]
      .filter((id) => id !== "")
      .map(retainImageUrl)
    return () => {
      for (const release of releases) release()
    }
  }, [fallbackId, thumbId])

  useEffect(() => {
    if (!pending) return
    let cancelled = false
    void resolvePreview(candidates, source).then((preview) => {
      if (!cancelled) setResolved({ candidates, preview: preview ?? null })
    })
    return () => {
      cancelled = true
    }
  }, [candidates, pending, source])

  let shown: ResolvedPreview | null | undefined
  if (assetId === undefined) shown = null
  else if (readyUrl !== undefined) shown = { assetId, url: readyUrl }
  else if (resolved?.candidates === candidates) shown = resolved.preview

  return {
    url: shown && shown.url,
    onError: () => {
      if (shown) setFailedIds((failed) => [...failed, shown.assetId])
    },
  }
}

export function ImageCard({ image, selected, className }: ImageCardProps) {
  const { url, onError } = usePreviewUrl(image)
  const source = useContext(ImageSourceContext)
  const cardRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef(image)
  useEffect(() => {
    imageRef.current = image
  })

  // Only once it is in view: a large board mounts many cards at once.
  const needsStill = source.kind === "own" && !image.thumbId
  useEffect(() => {
    const card = cardRef.current
    if (!needsStill || !card || typeof IntersectionObserver === "undefined") {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void ensureStill(imageRef.current)
      }
    })
    observer.observe(card)
    return () => observer.disconnect()
  }, [needsStill])
  const fitSize = fitImageToWidth(image.naturalWidth, image.naturalHeight)

  return (
    <div
      ref={cardRef}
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
