import { Suspense, lazy, useContext, useEffect, useRef, useState } from "react"
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play"
import type { PointerEvent as ReactPointerEvent } from "react"

import {
  cardFrame,
  cardFrameSelected,
  cardMediaOutline,
} from "@/components/markx/card-frame"
import { usePreviewUrl } from "@/components/markx/image-card"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { ResizeHandle } from "@/components/markx/resize-handle"
import { useCoarsePointer } from "@/hooks/use-coarse-pointer"
import { claimPlayer, dropPlayer } from "@/lib/markx/board-playback"
import { fitImageToWidth } from "@/lib/markx/geometry"
import { retainImageUrl } from "@/lib/markx/image-urls"
import {
  PROVIDER_NAMES,
  isGif,
  isVideo,
  videoProvider,
} from "@/lib/markx/video"
import { ensureClip, ensureStill, resolveClip } from "@/lib/markx/videos"
import type { PlaySource } from "@/lib/markx/videos"
import { cn } from "@/lib/utils"
import type { BoardImage } from "@/lib/markx/types"

const BoardPlayer = lazy(() => import("@/components/markx/board-player"))

/** Long enough to ignore cards that slide under the pointer during a pan. */
const HOVER_IN_MS = 120
/** A click captures the pointer for a moment, which looks like leaving. */
const HOVER_OUT_MS = 150

const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches

function useHover() {
  const [hovered, setHovered] = useState(false)
  const target = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const change = (next: boolean, delay: number) => (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse" || target.current === next) return
    target.current = next
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setHovered(next), delay)
  }
  const enter = change(true, HOVER_IN_MS)
  return {
    hovered,
    onPointerEnter: enter,
    // React misses the enter when a dialog closes over the card.
    onPointerMove: enter,
    onPointerLeave: change(false, HOVER_OUT_MS),
  }
}

/** Culled cards stay mounted, so a video must notice that it is off-screen. */
function useOnScreen(
  ref: React.RefObject<HTMLElement | null>,
  enabled: boolean
): boolean {
  const [onScreen, setOnScreen] = useState(true)
  useEffect(() => {
    const element = ref.current
    if (!enabled || !element || typeof IntersectionObserver === "undefined") {
      return
    }
    const observer = new IntersectionObserver((entries) =>
      setOnScreen(entries.at(-1)?.isIntersecting ?? true)
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled, ref])
  return onScreen
}

/**
 * A video or GIF on the board: a still image until the pointer rests on it
 * (or, on touch, until it is selected), then a silent looping player that
 * pauses and resumes. At rest it costs the same as an image.
 */
export function VideoCard({
  media,
  selected = false,
  interacting = false,
  simple = false,
}: {
  media: BoardImage
  selected?: boolean
  /** Being dragged or resized. */
  interacting?: boolean
  /** Seen from far away on a large board: leave out the small parts. */
  simple?: boolean
}) {
  const source = useContext(ImageSourceContext)
  const coarse = useCoarsePointer()
  const cardRef = useRef<HTMLDivElement>(null)
  const { hovered, ...hoverHandlers } = useHover()
  const [playSource, setPlaySource] = useState<PlaySource | null>(null)
  const [live, setLive] = useState(false)
  const [failed, setFailed] = useState(false)
  const onScreen = useOnScreen(cardRef, live)

  const wanted =
    (coarse ? selected : hovered) &&
    !interacting &&
    !prefersReducedMotion() &&
    !failed
  const playing = wanted && onScreen

  const { id, clipId, imageId } = media
  const mediaRef = useRef(media)
  useEffect(() => {
    mediaRef.current = media
  })

  useEffect(() => {
    if (!wanted) return
    setLive(true)
    claimPlayer(id, () => setLive(false), coarse)
  }, [coarse, id, wanted])
  useEffect(() => () => dropPlayer(id), [id])

  // The player had to make room for another one.
  useEffect(() => {
    if (!live) setPlaySource(null)
  }, [live])

  // Runs again when the clip is ready. Without a source (a GIF) it plays at
  // once; a video that plays its original changes over on the next hover.
  const hasSource = playSource !== null
  const playsClip = playSource?.isClip === true
  const wasWanted = useRef(false)
  useEffect(() => {
    const starting = wanted && !wasWanted.current
    wasWanted.current = wanted
    if (!wanted || !live || playsClip) return
    if (hasSource && !(starting && clipId)) return
    let cancelled = false
    void resolveClip(mediaRef.current, source).then((next) => {
      if (!cancelled) setPlaySource(next)
    })
    if (source.kind === "own") void ensureClip(mediaRef.current)
    return () => {
      cancelled = true
    }
  }, [clipId, hasSource, live, playsClip, source, wanted])

  // Only once it is in view: a large board mounts many cards at once.
  const needsStill =
    source.kind === "own" && isVideo(media) && !media.thumbId && !!imageId
  useEffect(() => {
    const card = cardRef.current
    if (!needsStill || !card || typeof IntersectionObserver === "undefined") {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void ensureStill(mediaRef.current)
      }
    })
    observer.observe(card)
    return () => observer.disconnect()
  }, [needsStill])

  useEffect(() => {
    const releases = [clipId, imageId]
      .filter((assetId) => !!assetId)
      .map((assetId) => retainImageUrl(assetId as string))
    return () => {
      for (const release of releases) release()
    }
  }, [clipId, imageId])

  const fitSize = fitImageToWidth(media.naturalWidth, media.naturalHeight)
  const gif = isGif(media)
  const provider = media.videoUrl ? videoProvider(media.videoUrl) : null
  const label = gif ? "GIF" : provider ? PROVIDER_NAMES[provider] : null

  return (
    <div
      ref={cardRef}
      data-video-card={playing ? "playing" : "paused"}
      className={cn(
        "group relative overflow-hidden",
        gif ? "bg-white" : "bg-ink",
        cardFrame,
        selected && cardFrameSelected
      )}
      style={{
        width: media.width ?? fitSize.width,
        height: media.height ?? fitSize.height,
      }}
      {...hoverHandlers}
    >
      <Still media={media} moving={playing && gif && !clipId} />
      {live && playSource ? (
        <Suspense fallback={null}>
          <BoardPlayer
            key={playSource.src}
            id={id}
            source={playSource}
            playing={playing}
            onError={() => setFailed(true)}
          />
        </Suspense>
      ) : null}
      {simple ? null : (
        <>
          <span className="pointer-events-none absolute bottom-3 left-3 flex h-7 items-center gap-1.5 rounded-full bg-black/60 px-2.5 text-[12px] font-medium text-white">
            <PlayIcon className="size-3" weight="fill" aria-hidden />
            {label}
          </span>
          <ResizeHandle selected={selected} />
        </>
      )}
    </div>
  )
}

/** The image shown while nothing plays. */
function Still({ media, moving }: { media: BoardImage; moving: boolean }) {
  const stored = usePreviewUrl(media)
  const [failedPoster, setFailedPoster] = useState<string | null>(null)
  const original = usePreviewUrl({
    imageId: moving ? media.imageId : "",
    thumbId: undefined,
  })

  const { posterUrl } = media
  // A GIF without a clip plays as itself; that cannot be paused, only hidden.
  const url =
    (moving && original.url) ||
    stored.url ||
    (posterUrl !== failedPoster ? posterUrl : undefined)
  if (!url) return null
  return (
    <img
      src={url}
      alt=""
      className={cn("size-full object-cover", cardMediaOutline)}
      draggable={false}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (url === posterUrl) setFailedPoster(url)
        else if (url === original.url) original.onError()
        else stored.onError()
      }}
    />
  )
}
