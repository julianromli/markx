import { useRef, useState } from "react"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { NoteBlankIcon } from "@phosphor-icons/react/dist/csr/NoteBlank"
import { VideoCameraIcon } from "@phosphor-icons/react/dist/csr/VideoCamera"

import { AddVideoDialog } from "@/components/markx/add-video-dialog"
import { AddLinkDialog } from "@/components/markx/dialogs"
import { ToolButton } from "@/components/markx/tool-button"

/** What an editor can add to a shared board: everything but folders. */
export function SharedBoardTools({
  onAddNote,
  onAddLink,
  onAddFiles,
  onAddVideoUrl,
}: {
  onAddNote: () => void
  onAddLink: (url: string) => void
  onAddFiles: (files: File[]) => void
  onAddVideoUrl: (url: string) => void
}) {
  const [linkOpen, setLinkOpen] = useState(false)
  const [videoOpen, setVideoOpen] = useState(false)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const pickFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    // So that picking the same file again counts as a change.
    event.target.value = ""
    if (files.length > 0) onAddFiles(files)
  }
  return (
    <>
      <div
        role="toolbar"
        aria-label="Add to this board"
        className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex w-72 max-w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-2xl bg-white/90 p-1 shadow-sm outline outline-1 outline-black/5 backdrop-blur md:top-1/2 md:bottom-auto md:left-3 md:w-auto md:translate-x-0 md:-translate-y-1/2 md:flex-col"
      >
        <ToolButton
          label="Note"
          icon={<NoteBlankIcon className="size-5" />}
          onClick={onAddNote}
        />
        <ToolButton
          label="Link"
          icon={<LinkIcon className="size-5" />}
          onClick={() => setLinkOpen(true)}
        />
        <ToolButton
          label="Image"
          icon={<ImageIcon className="size-5" />}
          onClick={() => imageInputRef.current?.click()}
        />
        <ToolButton
          label="Video"
          icon={<VideoCameraIcon className="size-5" />}
          onClick={() => setVideoOpen(true)}
        />
      </div>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={pickFiles}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*,image/gif"
        multiple
        className="hidden"
        onChange={pickFiles}
      />
      <AddLinkDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        onSubmit={onAddLink}
      />
      <AddVideoDialog
        open={videoOpen}
        onOpenChange={setVideoOpen}
        onPickFile={() => videoInputRef.current?.click()}
        onSubmitUrl={onAddVideoUrl}
      />
    </>
  )
}
