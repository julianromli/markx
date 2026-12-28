import { useEffect, useState } from "react"
import { toast } from "sonner"

import { Radio } from "@base-ui/react/radio"
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle"

import { Label } from "@/components/ui/label"
import { RadioGroup } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import {
  MIN_BOARD_PICTURES,
  SHARE_COVER_STYLES,
  shareCoverPath,
} from "@/lib/markx/share-cover"
import type { ShareCoverStyle } from "@/lib/markx/share-cover"
import type { SharedBoardCoverInfo } from "@/lib/markx/shared-board"
import { updateSharedBoardCoverStyle } from "@/lib/server/shared-board"
import { cn } from "@/lib/utils"

const STYLE_LABEL: Record<ShareCoverStyle, string> = {
  board: "Board",
  folder: "Folder",
}

/** Cloudflare's free plan draws one picture every 10 seconds. */
const RETRY_DELAY_MS = 11_000

/** The real preview image. The first request for one also draws it. */
function CoverImage({ src }: { src: string }) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading"
  )

  useEffect(() => {
    if (status !== "failed" || attempt > 0) return
    const timer = setTimeout(() => {
      setAttempt(1)
      setStatus("loading")
    }, RETRY_DELAY_MS)
    return () => clearTimeout(timer)
  }, [status, attempt])

  return (
    <>
      {status === "failed" && attempt > 0 ? (
        <span className="px-2 text-center text-xs text-ink-muted">
          Preview unavailable right now
        </span>
      ) : status !== "ready" ? (
        <Spinner />
      ) : null}
      <img
        key={attempt}
        src={src}
        alt=""
        draggable={false}
        className={cn(
          "absolute inset-0 size-full object-cover transition-opacity duration-200",
          status === "ready" ? "opacity-100" : "opacity-0"
        )}
        onLoad={() => setStatus("ready")}
        onError={() => setStatus("failed")}
      />
    </>
  )
}

/** Lets the owner pick the image other sites show for the share link. */
export function ShareCoverPicker({
  boardId,
  token,
  cover,
  onChange,
}: {
  boardId: string
  token: string
  cover: SharedBoardCoverInfo
  onChange: (style: ShareCoverStyle) => void
}) {
  async function pick(style: ShareCoverStyle) {
    const previous = cover.style
    onChange(style)
    try {
      const saved = await updateSharedBoardCoverStyle({
        data: { boardId, style },
      })
      if (saved) return
    } catch {
      // Handled below, the same as a refused save.
    }
    onChange(previous)
    toast.error("Could not change the link preview.")
  }

  const canUseBoard = cover.available.includes("board")
  return (
    <div className="space-y-1.5">
      <Label id="share-cover-label">Link preview</Label>
      {cover.available.length === 0 ? (
        <p className="text-xs text-pretty text-ink-muted">
          Add an image or a bookmark with a picture to give this board its own
          preview.
        </p>
      ) : (
        <>
          <RadioGroup
            aria-labelledby="share-cover-label"
            aria-describedby="share-cover-hint"
            className="grid-cols-2"
            value={cover.style}
            onValueChange={(value) => void pick(value as ShareCoverStyle)}
          >
            {SHARE_COVER_STYLES.map((style) => {
              const available = cover.available.includes(style)
              return (
                <Radio.Root
                  key={style}
                  value={style}
                  disabled={!available}
                  aria-label={STYLE_LABEL[style]}
                  className="group flex cursor-pointer flex-col gap-1.5 rounded-xl text-left outline-none data-disabled:cursor-not-allowed data-disabled:opacity-60"
                >
                  <span className="relative flex aspect-[1200/630] w-full items-center justify-center overflow-hidden rounded-xl bg-muted ring-1 ring-black/10 transition-shadow group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-data-checked:ring-2 group-data-checked:ring-ink">
                    {available ? (
                      <CoverImage
                        key={cover.version}
                        src={shareCoverPath(token, cover.version, style)}
                      />
                    ) : (
                      <span className="px-2 text-center text-xs text-pretty text-ink-muted">
                        Needs {MIN_BOARD_PICTURES} pictures
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-1 text-sm">
                    {STYLE_LABEL[style]}
                    <CheckCircleIcon
                      aria-hidden
                      weight="fill"
                      className="size-4 opacity-0 group-data-checked:opacity-100"
                    />
                  </span>
                </Radio.Root>
              )
            })}
          </RadioGroup>
          <p
            id="share-cover-hint"
            className="text-xs text-pretty text-ink-muted"
          >
            {canUseBoard
              ? "Shown when you post the link. Sites may keep showing the old preview for posts you already made."
              : `Shown when you post the link. Add images or bookmarks with a picture, ${MIN_BOARD_PICTURES} in total, to use Board.`}
          </p>
        </>
      )}
    </div>
  )
}
