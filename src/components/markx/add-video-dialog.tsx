import { useEffect, useState } from "react"
import { UploadSimpleIcon } from "@phosphor-icons/react/dist/csr/UploadSimple"

import type { FinalFocus } from "@/components/markx/dialogs"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "@/lib/markx/image-limits"
import { parseVideoUrl } from "@/lib/markx/video"

export function AddVideoDialog({
  open,
  onOpenChange,
  onPickFile,
  onSubmitUrl,
  finalFocus,
}: {
  finalFocus?: FinalFocus
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Opens the file picker; call directly from the click. */
  onPickFile: () => void
  onSubmitUrl: (url: string) => void
}) {
  const [url, setUrl] = useState("")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setUrl("")
    setError(null)
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        finalFocus={finalFocus}
        className="pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>Add video</DialogTitle>
        </DialogHeader>
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-20 w-full py-4"
          onClick={() => {
            onPickFile()
            onOpenChange(false)
          }}
        >
          <span className="flex flex-col items-center gap-1">
            <span className="flex items-center gap-2">
              <UploadSimpleIcon className="size-4" weight="regular" />
              Upload a video or GIF
            </span>
            <span className="text-[13px] font-normal text-ink-muted">
              Videos up to {MAX_VIDEO_BYTES / 1_000_000} MB, GIFs up to{" "}
              {MAX_IMAGE_BYTES / 1024 / 1024} MB
            </span>
          </span>
        </Button>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            const parsed = parseVideoUrl(url)
            if (!parsed.ok) {
              setError(parsed.reason)
              return
            }
            onSubmitUrl(parsed.url)
            onOpenChange(false)
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="video-url-input">Or paste a video URL</Label>
            <Input
              id="video-url-input"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="YouTube, Vimeo, Twitch, Wistia, or a file"
              value={url}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "video-url-error" : undefined}
              onChange={(e) => {
                setUrl(e.target.value)
                if (error) setError(null)
              }}
              autoFocus
            />
            {error ? (
              <p
                id="video-url-error"
                role="alert"
                className="text-[13px] text-destructive"
              >
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit">Add video</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
