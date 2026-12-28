import { memo, useEffect, useRef, useState } from "react"
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react"
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check"
import { CopySimpleIcon } from "@phosphor-icons/react/dist/csr/CopySimple"

import {
  cardFrame,
  cardFrameSelected,
  cardMediaOutline,
} from "@/components/markx/card-frame"
import { ResizeHandle } from "@/components/markx/resize-handle"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DOUBLE_CLICK_MS } from "@/lib/markx/board-gesture"
import { BOOKMARK_SIZE, DRAG_THRESHOLD } from "@/lib/markx/geometry"
import { cn } from "@/lib/utils"
import type { Bookmark } from "@/lib/markx/types"

const URL_TOOLTIP_DELAY_MS = 500
const COPIED_RESET_MS = 1500
/** Matches the board's long press: a longer touch opens the context menu. */
const TAP_MAX_MS = 500

type BookmarkCardProps = {
  bookmark: Bookmark
  selected?: boolean
  /** True while this card is being dragged or resized on the board. */
  interacting?: boolean
  className?: string
}

/** What a bookmark shows when it has no preview image that loads. */
export function BookmarkFallback({ bookmark }: { bookmark: Bookmark }) {
  const [failedFavicon, setFailedFavicon] = useState<string | null>(null)
  const hasFavicon =
    Boolean(bookmark.faviconUrl) && failedFavicon !== bookmark.faviconUrl
  return (
    <div className="flex size-full animate-in flex-col items-center justify-center gap-3 px-8 text-center text-white transition-opacity duration-300 ease-[var(--ease-out-strong)] fade-in">
      {hasFavicon ? (
        <img
          src={bookmark.faviconUrl}
          alt=""
          className="size-12 rounded-xl outline outline-1 outline-white/15"
          draggable={false}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedFavicon(bookmark.faviconUrl ?? null)}
        />
      ) : (
        <span className="text-3xl font-semibold tracking-tight">
          {bookmark.title.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="space-y-1">
        <p className="text-[22px] font-semibold tracking-tight text-balance">
          {bookmark.title}
        </p>{" "}
        {bookmark.description ? (
          <p className="line-clamp-2 text-[13px] text-pretty text-white/65">
            {bookmark.description}
          </p>
        ) : null}
      </div>
    </div>
  )
}

export const BookmarkCard = memo(function BookmarkCard({
  bookmark,
  selected,
  interacting = false,
  className,
}: BookmarkCardProps) {
  // Preview and favicon are hotlinked from the origin, which may delete the file
  // or start blocking hotlinks long after the URL was cached. Remember which URL
  // failed rather than a bare flag, so a later enrichment gets a fresh attempt.
  const [failedPreview, setFailedPreview] = useState<string | null>(null)
  const [urlOpen, setUrlOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedResetRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The last press on the card was a finger, not a mouse. */
  const touchedRef = useRef(false)
  const pressRef = useRef<AbortController | null>(null)
  const lastTapRef = useRef(-Infinity)

  const hasImage =
    Boolean(bookmark.imageUrl) && failedPreview !== bookmark.imageUrl
  const isEnriching = bookmark.enrichStatus === "pending" && !hasImage
  const brandFallback = !hasImage
  const width = bookmark.width ?? BOOKMARK_SIZE.width
  const height = bookmark.height ?? BOOKMARK_SIZE.height

  // Close when a drag/resize begins (React "adjust during render" pattern —
  // avoids a prop→setState effect).
  const [prevInteracting, setPrevInteracting] = useState(interacting)
  if (interacting !== prevInteracting) {
    setPrevInteracting(interacting)
    if (interacting && urlOpen) setUrlOpen(false)
  }
  // A tapped card keeps its URL up while it is selected.
  const [prevSelected, setPrevSelected] = useState(selected)
  if (selected !== prevSelected) {
    setPrevSelected(selected)
    if (!selected && urlOpen) setUrlOpen(false)
  }

  function clearCopiedReset() {
    if (copiedResetRef.current == null) return
    clearTimeout(copiedResetRef.current)
    copiedResetRef.current = null
  }

  useEffect(() => {
    return () => {
      pressRef.current?.abort()
      if (copiedResetRef.current != null) {
        clearTimeout(copiedResetRef.current)
        copiedResetRef.current = null
      }
    }
  }, [])

  /**
   * Touch has no hover, so a tap shows the URL. A hold opens the menu and a
   * double tap the link; both put the URL away. An open tooltip is left alone
   * until the press turns out to be one of these, so a tap never blinks it.
   */
  function openUrlOnTap(e: ReactPointerEvent) {
    touchedRef.current = e.pointerType === "touch"
    if (!touchedRef.current || !e.isPrimary) return

    const { pointerId, clientX, clientY, timeStamp } = e
    const isDoubleTap = timeStamp - lastTapRef.current < DOUBLE_CLICK_MS
    // Only a finished tap counts as the first half of a double tap.
    lastTapRef.current = -Infinity
    pressRef.current?.abort()
    const press = new AbortController()
    pressRef.current = press
    const { signal } = press

    const hold = setTimeout(() => {
      press.abort()
      setUrlOpen(false)
    }, TAP_MAX_MS)
    signal.addEventListener("abort", () => clearTimeout(hold))

    // On window: the board captures the pointer, so the card never hears it.
    const listen = (type: string, handle: (ev: PointerEvent) => void) =>
      window.addEventListener(type, handle as EventListener, { signal })
    listen("pointerup", (ev) => {
      if (ev.pointerId !== pointerId) return
      press.abort()
      if (!isDoubleTap) lastTapRef.current = timeStamp
      setUrlOpen(!isDoubleTap)
    })
    listen("pointermove", (ev) => {
      if (ev.pointerId !== pointerId) return
      const moved = Math.hypot(ev.clientX - clientX, ev.clientY - clientY)
      if (moved >= DRAG_THRESHOLD) press.abort()
    })
    listen("pointercancel", () => press.abort())
    // A second finger makes it a pinch.
    listen("pointerdown", (ev) => {
      if (ev.pointerId !== pointerId) press.abort()
    })
  }

  async function copyUrl(e: ReactMouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(bookmark.url)
    } catch {
      return
    }
    setCopied(true)
    clearCopiedReset()
    copiedResetRef.current = setTimeout(() => {
      copiedResetRef.current = null
      setCopied(false)
    }, COPIED_RESET_MS)
  }

  return (
    <Tooltip
      open={urlOpen && !interacting}
      onOpenChange={(next, { reason }) => {
        // The click that follows a tap must not close what the tap opened, nor
        // the `mouseleave` some browsers send with it.
        if (
          !next &&
          touchedRef.current &&
          (reason === "trigger-press" || reason === "trigger-hover")
        ) {
          return
        }
        if (interacting) {
          setUrlOpen(false)
          clearCopiedReset()
          setCopied(false)
          return
        }
        setUrlOpen(next)
        if (!next) {
          clearCopiedReset()
          setCopied(false)
        }
      }}
      disabled={interacting}
    >
      <TooltipTrigger
        delay={URL_TOOLTIP_DELAY_MS}
        closeDelay={150}
        closeOnClick
        render={(props) => {
          const {
            className: triggerClassName,
            style: triggerStyle,
            onPointerDown,
            onPointerLeave,
            ...rest
          } = props
          return (
            <div
              {...rest}
              className={cn(
                "group relative overflow-hidden",
                cardFrame,
                selected && cardFrameSelected,
                bookmark.highlight && "markx-bookmark-highlight",
                brandFallback ? "bg-ink" : "bg-white",
                triggerClassName,
                className
              )}
              style={{
                ...triggerStyle,
                width,
                height,
              }}
              onPointerLeave={(e) => {
                onPointerLeave?.(e)
                // Comes before `mouseleave`: a real mouse still closes the URL,
                // even one that was over the card when a finger touched it.
                if (e.pointerType === "mouse") touchedRef.current = false
              }}
              onPointerDown={(e) => {
                onPointerDown?.(e)
                openUrlOnTap(e)
              }}
            >
              {hasImage ? (
                <img
                  src={bookmark.imageUrl}
                  alt=""
                  className={cn(
                    "size-full animate-in object-cover transition-opacity duration-300 ease-[var(--ease-out-strong)] fade-in",
                    cardMediaOutline
                  )}
                  draggable={false}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedPreview(bookmark.imageUrl ?? null)}
                />
              ) : isEnriching ? (
                <div
                  aria-busy="true"
                  aria-label="Loading preview"
                  className="relative size-full overflow-hidden bg-ink"
                >
                  <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-[#2a2a2a] via-[#3d3d3d] to-[#242424]" />
                  <div className="absolute inset-0 -translate-x-full animate-[bookmark-shimmer_1.4s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/10 to-transparent" />
                </div>
              ) : (
                <BookmarkFallback bookmark={bookmark} />
              )}

              <ResizeHandle selected={selected} />
            </div>
          )
        }}
      />
      <TooltipContent
        side="top"
        align="center"
        className="relative max-w-md py-1.5 pr-3 pl-3"
      >
        {/*
          URL drives the tooltip width; the copy control sits in reserved
          end padding so geometric center stays on the text (and the card).
        */}
        <span className="block max-w-full pr-7 text-left break-all whitespace-normal select-text">
          {bookmark.url}
        </span>
        <button
          type="button"
          aria-label={copied ? "Copied" : "Copy URL"}
          className={cn(
            "absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-lg",
            "text-background/80 outline-none",
            // Extend hit area without changing visible size (dense desktop ≥40px).
            "before:absolute before:top-1/2 before:left-1/2 before:size-10 before:-translate-x-1/2 before:-translate-y-1/2 pointer-coarse:before:size-11",
            "transition-[transform,background-color,color] duration-150 ease-[cubic-bezier(0.2,0,0,1)]",
            "focus-visible:ring-2 focus-visible:ring-background/40",
            "active:scale-[0.96]",
            "hover-fine:hover:bg-background/15 hover-fine:hover:text-background"
          )}
          onPointerDown={(e) => {
            // Keep the board from starting a drag; keep the tooltip open.
            e.stopPropagation()
          }}
          onClick={(e) => {
            void copyUrl(e)
          }}
        >
          <span className="relative size-3.5" aria-hidden>
            <CopySimpleIcon
              weight="bold"
              className={cn(
                "absolute inset-0 size-3.5 transition-[opacity,filter,transform] duration-200 ease-[cubic-bezier(0.2,0,0,1)]",
                copied
                  ? "scale-[0.25] opacity-0 blur-[4px]"
                  : "blur-0 scale-100 opacity-100"
              )}
            />
            <CheckIcon
              weight="bold"
              className={cn(
                "absolute inset-0 size-3.5 transition-[opacity,filter,transform] duration-200 ease-[cubic-bezier(0.2,0,0,1)]",
                copied
                  ? "blur-0 scale-100 opacity-100"
                  : "scale-[0.25] opacity-0 blur-[4px]"
              )}
            />
          </span>
        </button>
      </TooltipContent>
    </Tooltip>
  )
})
