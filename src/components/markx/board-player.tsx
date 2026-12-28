import { createPlayer, features } from "@videojs/react"
import type { Media } from "@videojs/media"
import { useEffect, useRef, useState } from "react"

import { LazyVideo } from "@/components/markx/lazy-video"
import { savePosition, savedPosition } from "@/lib/markx/board-playback"
import type { PlaySource } from "@/lib/markx/videos"
import { cn } from "@/lib/utils"

/** Playback only: the board shows no controls, so it loads none. */
const { Player } = createPlayer({ features: [features.playback] })

type Playable = Media & {
  play: () => Promise<void>
  pause: () => void
  currentTime: number
}

/**
 * A silent, looping video on the board. In its own chunk: a board without a
 * hovered video never downloads Video.js.
 */
export default function BoardPlayer({
  id,
  source,
  playing,
  onError,
}: {
  id: string
  source: PlaySource
  playing: boolean
  onError: () => void
}) {
  const mediaRef = useRef<Playable | null>(null)
  const [media, setMedia] = useState<Playable | null>(null)
  const [started, setStarted] = useState(false)
  const resumed = useRef(false)

  useEffect(() => {
    if (!media) return
    if (!playing) {
      media.pause()
      return
    }
    // Rejects when the browser blocks it (iOS in low power mode) or when
    // `pause` comes first. The still stays up in both cases.
    Promise.resolve(media.play()).catch(() => undefined)
  }, [media, playing])

  useEffect(() => {
    if (!media) return
    return () => {
      // An embed may be torn down already.
      try {
        if (media.currentTime > 0) savePosition(id, media.currentTime)
      } catch {
        // Then the next player starts from the beginning.
      }
    }
  }, [id, media])

  const resume = () => {
    const position = savedPosition(id)
    if (resumed.current || !mediaRef.current) return
    resumed.current = true
    if (position > 0) mediaRef.current.currentTime = position
  }

  return (
    <Player>
      <LazyVideo
        mediaRef={(next: Media | null) => {
          mediaRef.current = next as Playable | null
          setMedia(next as Playable | null)
        }}
        src={source.src}
        type={source.type}
        muted
        loop
        playsInline
        preload="auto"
        disablePictureInPicture
        tabIndex={-1}
        aria-hidden
        onLoadedMetadata={resume}
        onPlaying={() => setStarted(true)}
        onError={onError}
        // The board handles every press. An embed would swallow them.
        className={cn(
          "pointer-events-none absolute inset-0 size-full border-0 object-cover transition-opacity duration-150",
          !started && "opacity-0"
        )}
      />
    </Player>
  )
}
