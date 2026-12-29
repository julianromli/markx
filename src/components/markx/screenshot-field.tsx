import { useEffect, useRef, useState } from "react"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { XIcon } from "@phosphor-icons/react/dist/csr/X"

import { Button } from "@/components/ui/button"
import { SCREENSHOT_MIMES, screenshotError } from "@/lib/markx/feedback"
import { cn } from "@/lib/utils"

/**
 * One optional image: chosen, pasted, or dropped. While mounted it takes
 * pastes and drops from the whole window, because a file dropped next to the
 * field would otherwise replace the page.
 */
export function ScreenshotField({
  file,
  onChange,
  disabled,
}: {
  file: File | null
  onChange: (file: File | null) => void
  disabled: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => {
      URL.revokeObjectURL(url)
      setPreview(null)
    }
  }, [file])

  function attach(next: File | undefined) {
    if (!next || disabled) return
    const problem = screenshotError(next)
    setError(problem)
    if (!problem) onChange(next)
  }
  const latestAttach = useRef(attach)
  latestAttach.current = attach

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData
      // Office apps add a picture of copied text; there the text is meant.
      if (!data?.files.length || data.getData("text/plain")) return
      event.preventDefault()
      latestAttach.current(data.files[0])
    }
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(true)
    }
    const onDragLeave = (event: DragEvent) => {
      // Null once the pointer leaves the window.
      if (!event.relatedTarget) setDragging(false)
    }
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(false)
      latestAttach.current(event.dataTransfer?.files[0])
    }
    window.addEventListener("paste", onPaste)
    window.addEventListener("dragover", onDragOver)
    window.addEventListener("dragleave", onDragLeave)
    window.addEventListener("drop", onDrop)
    return () => {
      window.removeEventListener("paste", onPaste)
      window.removeEventListener("dragover", onDragOver)
      window.removeEventListener("dragleave", onDragLeave)
      window.removeEventListener("drop", onDrop)
    }
  }, [])

  return (
    <div className="space-y-2">
      <div className="text-sm font-medium" id="feedback-screenshot-label">
        Screenshot{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={SCREENSHOT_MIMES.join(",")}
        aria-labelledby="feedback-screenshot-label"
        className="hidden"
        onChange={(event) => {
          attach(event.target.files?.[0])
          // Lets the same file be chosen again after it was removed.
          event.target.value = ""
        }}
      />
      {file ? (
        <div
          className={cn(
            "flex items-center gap-3 rounded-2xl p-2 ring-1 ring-black/10",
            dragging && "ring-2 ring-ink"
          )}
        >
          {preview ? (
            <img
              src={preview}
              alt="Screenshot preview"
              className="h-14 w-20 shrink-0 rounded-lg bg-muted object-cover"
            />
          ) : null}
          <FileName name={file.name} />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Remove screenshot"
            className="pointer-coarse:size-11"
            disabled={disabled}
            onClick={() => {
              setError(null)
              onChange(null)
            }}
          >
            <XIcon />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          aria-describedby={error ? "feedback-screenshot-error" : undefined}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-black/20 px-3 py-4 text-sm text-muted-foreground transition-colors outline-none hover:bg-black/[0.03] focus-visible:ring-3 focus-visible:ring-ring/50",
            dragging && "border-ink bg-black/[0.03] text-ink"
          )}
        >
          <ImageIcon className="size-5 shrink-0" />
          <span className="pointer-coarse:hidden">
            Paste, drop, or choose an image, up to 10 MB
          </span>
          <span className="hidden pointer-coarse:inline">
            Choose an image, up to 10 MB
          </span>
        </button>
      )}
      {error ? (
        <p
          id="feedback-screenshot-error"
          role="alert"
          className="text-[13px] text-destructive"
        >
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** Shortens a long name in the middle, so the extension stays visible. */
function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf(".")
  const split = dot > 0 ? dot : name.length
  return (
    <span className="flex min-w-0 flex-1 text-sm" title={name}>
      <span className="truncate">{name.slice(0, split)}</span>
      <span className="shrink-0">{name.slice(split)}</span>
    </span>
  )
}
