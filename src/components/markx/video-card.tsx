import { useContext, useEffect, useRef, useState } from "react"
import type BoardPlayer from "@/components/markx/board-player"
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

type Player = typeof BoardPlayer

let loadedPlayer: Player | null = null

async function loadPlayer(): Promise<Player> {
  loadedPlayer ??= (await import("@/components/markx/board-player")).default
  return loadedPlayer
}

/**
 * The player, once it is there. Not `lazy`: React shows what was suspended
 * only after 300 ms, even when the code has already arrived.
 */
function usePlayer(enabled: boolean): Player | null {
  const [Player, setPlayer] = useState(() => loadedPlayer)
  if (!Player && loadedPlayer) setPlayer(() => loadedPlayer)
  const missing = enabled && !Player
  useEffect(() => {
    if (!missing) return
    let cancelled = false
    loadPlayer().then(
      (loaded) => {
        if (!cancelled) setPlayer(() => loaded)
      },
      // The next hover tries again.
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [missing])
  return Player
}

/** After the board has painted; a hover before then loads it at once. */
const PLAYER_PRELOAD_MS = 300
let playerPreload: ReturnType<typeof setTimeout> | undefined

/** The first video on a board gets the player ready for the first hover. */
function preloadPlayer() {
  playerPreload ??= setTimeout(
    () => void loadPlayer().catch(() => undefined),
    PLAYER_PRELOAD_MS
  )
}

/** Long enough to ignore cards that slide under the pointer during a pan. */
const HOVER_IN_MS = 80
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
  /** The address that is playing, or that the browser refuses to play. */
  const [settledSrc, setSettledSrc] = useState<string | null>(null)
  const [noStill, setNoStill] = useState(false)
  const onScreen = useOnScreen(cardRef, live)

  const wanted =
    (coarse ? selected : hovered) &&
    !interacting &&
    !prefersReducedMotion() &&
    !failed
  const playing = wanted && onScreen
  const Player = usePlayer(wanted)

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

  const needsOriginal = !clipId || (hasSource && !playsClip)

  // Only once it is in view: a large board mounts many cards at once.
  const needsStill =
    source.kind === "own" && isVideo(media) && !media.thumbId && !!imageId
  useEffect(preloadPlayer, [])
  const isOwnFile = source.kind === "own" && !!imageId
  useEffect(() => {
    const card = cardRef.current
    if (!isOwnFile || !card || typeof IntersectionObserver === "undefined") {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      if (needsStill) {
        void ensureStill(mediaRef.current).then((made) => setNoStill(!made))
      }
      // Has the address at hand, so that a hover starts playing at once.
      void resolveClip(mediaRef.current, source)
    })
    observer.observe(card)
    return () => observer.disconnect()
  }, [clipId, isOwnFile, needsStill, source])

  useEffect(() => {
    // The original can be large: hold on to it only while it is what plays.
    const releases = [clipId, needsOriginal ? imageId : undefined]
      .filter((assetId) => !!assetId)
      .map((assetId) => retainImageUrl(assetId as string))
    return () => {
      for (const release of releases) release()
    }
  }, [clipId, imageId, needsOriginal])

  const fitSize = fitImageToWidth(media.naturalWidth, media.naturalHeight)
  const gif = isGif(media)
  const provider = media.videoUrl ? videoProvider(media.videoUrl) : null
  const movingGif = playing && gif && !clipId
  // Shown late (see `.media-shimmer`): most videos start before it does.
  const waiting =
    playing && !movingGif && settledSrc !== (playSource?.src ?? "")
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
      {needsStill && !noStill ? (
        <div aria-hidden className="media-placeholder absolute inset-0" />
      ) : null}
      <Still media={media} moving={movingGif} noStill={noStill} />
      {live && playSource && Player ? (
        <Player
          key={playSource.src}
          id={id}
          source={playSource}
          playing={playing}
          onStarted={() => setSettledSrc(playSource.src)}
          onBlocked={() => setSettledSrc(playSource.src)}
          onError={() => setFailed(true)}
        />
      ) : null}
      {waiting ? (
        <div
          aria-hidden
          data-video-waiting
          className="media-shimmer pointer-events-none absolute inset-0"
        />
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
function Still({
  media,
  moving,
  noStill,
}: {
  media: BoardImage
  moving: boolean
  /** Making one failed. */
  noStill: boolean
}) {
  const stored = usePreviewUrl(media)
  const [failedPoster, setFailedPoster] = useState<string | null>(null)
  const original = usePreviewUrl({
    imageId: moving ? media.imageId : "",
    thumbId: undefined,
  })

  const { posterUrl } = media
  // Only a still that arrives later fades in, not every card on opening.
  const [arrivesLate] = useState(!media.thumbId && !posterUrl)
  // A GIF without a clip plays as itself; that cannot be paused, only hidden.
  const url =
    (moving && original.url) ||
    stored.url ||
    (posterUrl !== failedPoster ? posterUrl : undefined)
  if (!url) return <FirstFrame media={media} noStill={noStill} />
  return (
    <img
      src={url}
      alt=""
      className={cn(
        "relative size-full object-cover",
        arrivesLate && "media-reveal-in",
        cardMediaOutline
      )}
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

/**
 * First frame of a video that has no still and gets none here: one linked by
 * its file address, one on a board that belongs to someone else, or one whose
 * still could not be made.
 */
function FirstFrame({
  media,
  noStill,
}: {
  media: BoardImage
  noStill: boolean
}) {
  const source = useContext(ImageSourceContext)
  const [src, setSrc] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const { clipId, imageId, videoUrl } = media
  const isFile = videoUrl ? videoProvider(videoUrl) === "file" : isVideo(media)
  const wanted =
    isFile && (videoUrl !== undefined || source.kind !== "own" || noStill)
  const mediaRef = useRef(media)
  useEffect(() => {
    mediaRef.current = media
  })

  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    void resolveClip(mediaRef.current, source).then((found) => {
      if (!cancelled) setSrc(found?.src ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [clipId, imageId, source, videoUrl, wanted])

  if (!wanted || !src) return null
  return (
    <video
      src={src}
      muted
      playsInline
      preload="metadata"
      tabIndex={-1}
      aria-hidden
      className={cn(
        "media-reveal pointer-events-none relative size-full object-cover",
        !ready && "media-reveal-hidden"
      )}
      onLoadedData={() => setReady(true)}
    />
  )
}
