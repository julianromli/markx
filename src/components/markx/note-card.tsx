import { Suspense, lazy, useState } from "react"
import { CopySimpleIcon } from "@phosphor-icons/react/dist/csr/CopySimple"
import { toast } from "sonner"

import { NOTE_COLORS } from "@/components/markx/note-color-choices"
import { ResizeHandle } from "@/components/markx/resize-handle"
import { useIsMobile } from "@/hooks/use-mobile"
import { NOTE_SIZE } from "@/lib/markx/geometry"
import { noteHtmlToText } from "@/lib/markx/note-text"
import { cn } from "@/lib/utils"
import type { Note, NoteFont, NoteSize } from "@/lib/markx/types"

// Tiptap + ProseMirror only ship (and an editor instance only exists) while a
// note is actually being edited — the static view renders plain HTML.
const NoteEditor = lazy(() => import("@/components/markx/note-editor"))

type NoteCardProps = {
  note: Note
  selected?: boolean
  editing?: boolean
  onCommit?: (content: string, session: string) => void
  onExitEdit?: () => void
  /**
   * Read-only shared board: the text scrolls and can be copied. On draggable
   * boards it must not scroll: a native scroller lets the browser cancel touch
   * drags.
   */
  readOnly?: boolean
  /** Set for guests: called instead of copying the text. */
  onLogInToCopy?: () => void
  onStyleChange?: (
    style: Partial<Pick<Note, "color" | "font" | "fontSize">>
  ) => void
  className?: string
}

export const NOTE_FONTS: Record<NoteFont, string> = {
  sans: "var(--font-sans), ui-sans-serif, system-ui, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  mono: "ui-monospace, 'SF Mono', Menlo, Monaco, Consolas, monospace",
  hand: "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive",
}

export const NOTE_FONT_SIZES: Record<NoteSize, number> = {
  s: 14,
  m: 18,
  l: 24,
  xl: 32,
}

export function EmptyNoteHint() {
  const isMobile = useIsMobile()
  return (
    <p className="text-ink/70">
      {isMobile ? "Double-tap to edit" : "Double-click to edit"}
    </p>
  )
}

function CopyNoteButton({
  text,
  onLogInToCopy,
}: {
  text: string
  onLogInToCopy?: () => void
}) {
  return (
    <button
      type="button"
      aria-label="Copy note text"
      title="Copy note text"
      className={cn(
        // `hidden` rather than `opacity-0`, for the reason in ResizeHandle.
        // Touch has no hover, so there it always shows, and larger because the
        // board is usually zoomed out.
        "absolute right-2 bottom-2 hidden size-9 items-center justify-center rounded-lg bg-white/80 text-ink shadow-sm outline-none group-focus-within:flex group-hover:flex hover:bg-white focus-visible:ring-2 focus-visible:ring-black/70 active:scale-[0.96] [[data-board-item]:focus-visible_&]:flex",
        "pointer-coarse:flex pointer-coarse:size-14 pointer-coarse:before:absolute pointer-coarse:before:-inset-4"
      )}
      // Keep the board from panning or counting a double press.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        if (onLogInToCopy) {
          onLogInToCopy()
          return
        }
        void (async () => {
          try {
            await navigator.clipboard.writeText(text)
            toast("Note copied")
          } catch {
            toast("Couldn't copy the note. Please try again.")
          }
        })()
      }}
    >
      <CopySimpleIcon
        className="size-4 pointer-coarse:size-7"
        weight="regular"
      />
    </button>
  )
}

export function NoteCard({
  note,
  selected,
  editing,
  onCommit,
  onExitEdit,
  onStyleChange,
  readOnly = false,
  onLogInToCopy,
  className,
}: NoteCardProps) {
  const width = note.width ?? NOTE_SIZE.width
  const height = note.height ?? NOTE_SIZE.height
  const isMobile = useIsMobile()
  // Callback ref as state so the lazily-mounted editor receives a non-null
  // portal target on its first render.
  const [container, setContainer] = useState<HTMLDivElement | null>(null)

  const fontFamily = NOTE_FONTS[note.font]
  const fontSize = NOTE_FONT_SIZES[note.fontSize]

  const staticContent = note.content ? (
    <div
      className="[&_p]:my-0 [&_p+p]:mt-2 [&_strong]:font-semibold"
      dangerouslySetInnerHTML={{ __html: note.content }}
    />
  ) : readOnly ? null : (
    <EmptyNoteHint />
  )
  // The board pans on drag, so the text cannot be selected by hand.
  const copyableText = readOnly ? noteHtmlToText(note.content) : ""

  return (
    <div
      ref={setContainer}
      className={cn("relative", className)}
      style={{ width, height }}
    >
      <div
        className={cn(
          "group relative flex h-full flex-col overflow-hidden rounded-[12px] p-4 shadow-[3px_3px_8px_rgba(0,0,0,0.08),11px_10px_15px_rgba(0,0,0,0.06)]",
          selected &&
            "ring-2 ring-board-selected/80 ring-offset-2 ring-offset-transparent"
        )}
        style={{ backgroundColor: NOTE_COLORS[note.color] }}
      >
        {/* Scrollable only while editing or on a read-only board. On a
            draggable board a native scroller would let the browser claim
            touch drags and cancel the board gesture. */}
        <div
          className={cn(
            "min-h-0 flex-1 leading-snug text-ink",
            editing || readOnly ? "overflow-y-auto" : "overflow-hidden"
          )}
          style={{ fontFamily, fontSize }}
        >
          {editing ? (
            <Suspense fallback={staticContent}>
              <NoteEditor
                note={note}
                isMobile={isMobile}
                container={container}
                onCommit={onCommit}
                onExitEdit={onExitEdit}
                onStyleChange={onStyleChange}
              />
            </Suspense>
          ) : (
            staticContent
          )}
        </div>

        {copyableText ? (
          <CopyNoteButton text={copyableText} onLogInToCopy={onLogInToCopy} />
        ) : null}
        {!editing && !readOnly ? <ResizeHandle selected={selected} /> : null}
      </div>
    </div>
  )
}
