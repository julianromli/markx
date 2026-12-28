import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { Radio } from "@base-ui/react/radio"
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle"

import { Label } from "@/components/ui/label"
import { RadioGroup } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { shareCoverPath } from "@/lib/markx/share-cover"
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
  /** Saves run one after another, so the last pick is the one that stays. */
  const queue = useRef(Promise.resolve())
  const savedStyle = useRef(cover.style)
  const lastPick = useRef(cover.style)
  const pending = useRef(0)

  function pick(style: ShareCoverStyle) {
    // With no save under way, `cover` is what the server last reported.
    if (pending.current === 0) savedStyle.current = cover.style
    pending.current += 1
    lastPick.current = style
    onChange(style)
    queue.current = queue.current.then(async () => {
      const saved = await updateSharedBoardCoverStyle({
        data: { boardId, style },
      }).catch(() => false)
      pending.current -= 1
      if (saved) {
        savedStyle.current = style
        return
      }
      if (lastPick.current === style) onChange(savedStyle.current)
      toast.error("Could not change the link preview.")
    })
  }

  // The first request draws the image, which takes several seconds: longer than
  // some sites wait. Two styles load below; draw an only style here.
  const onlyStyle = cover.available.length === 1 ? cover.available[0] : null
  useEffect(() => {
    if (!onlyStyle) return
    new Image().src = shareCoverPath(token, cover.version, onlyStyle)
  }, [token, cover.version, onlyStyle])

  // With one style or none there is nothing to pick.
  if (cover.available.length < 2) return null

  return (
    <div className="space-y-1.5">
      <Label id="share-cover-label">Link preview</Label>
      <RadioGroup
        aria-labelledby="share-cover-label"
        className="grid-cols-2"
        value={cover.style}
        onValueChange={(value) => pick(value as ShareCoverStyle)}
      >
        {cover.available.map((style) => (
          <Radio.Root
            key={style}
            value={style}
            aria-label={STYLE_LABEL[style]}
            className="group flex cursor-pointer flex-col gap-1.5 rounded-xl text-left outline-none"
          >
            <span className="relative flex aspect-[1200/630] w-full items-center justify-center overflow-hidden rounded-xl bg-muted ring-1 ring-black/10 transition-shadow group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-data-checked:ring-2 group-data-checked:ring-ink">
              <CoverImage
                key={cover.version}
                src={shareCoverPath(token, cover.version, style)}
              />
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
        ))}
      </RadioGroup>
    </div>
  )
}
