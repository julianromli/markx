import { NoteColorChoices } from "./note-color-choices"

import { ArrowBendUpRightIcon } from "@phosphor-icons/react/dist/csr/ArrowBendUpRight"
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/csr/ArrowSquareOut"
import { CopySimpleIcon } from "@phosphor-icons/react/dist/csr/CopySimple"
import { CornersInIcon } from "@phosphor-icons/react/dist/csr/CornersIn"
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple"
import { FolderSimpleIcon } from "@phosphor-icons/react/dist/csr/FolderSimple"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { NoteBlankIcon } from "@phosphor-icons/react/dist/csr/NoteBlank"
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple"
import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"
import { VideoCameraIcon } from "@phosphor-icons/react/dist/csr/VideoCamera"

import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu"
import type { BoardItemModel } from "@/lib/markx/geometry"
import type { BoardImage } from "@/lib/markx/types"
import { isVideo } from "@/lib/markx/video"

type WorkspaceContextMenuProps = {
  mode: "home" | "folder"
  contextPoint: { x: number; y: number }
  selectedIds: Set<string>
  selectedNotes: Extract<BoardItemModel, { kind: "note" }>[]
  /** Set when exactly one image is selected. */
  selectedImage: BoardImage | null
  selectedOpenable: boolean
  selectedRenamable: boolean
  /** The selection has somewhere to move to (see board-items.ts). */
  canMove: boolean
  /** One folder of the user's own is selected. */
  canShare: boolean
  onCreateFolder: (point: { x: number; y: number }) => void
  onCreateBookmark: (point: { x: number; y: number }) => void
  onCreateNote: (point: { x: number; y: number }) => void
  onAddImage: (point: { x: number; y: number }) => void
  onAddVideo: (point: { x: number; y: number }) => void
  onDelete: (ids: string[]) => void
  onMove: () => void
  onOpen: (id: string) => void
  onCopyImage: (image: BoardImage) => void
  onDownloadImage: (image: BoardImage) => void
  onRename: (id: string) => void
  onShare: (id: string) => void
  onResetSizes: (ids: string[]) => void
  onSetNoteColor: (
    ids: string[],
    color: Extract<BoardItemModel, { kind: "note" }>["data"]["color"]
  ) => void
}

export function WorkspaceContextMenu({
  mode,
  contextPoint,
  selectedIds,
  selectedNotes,
  selectedImage,
  selectedOpenable,
  selectedRenamable,
  canMove,
  canShare,
  onCreateFolder,
  onCreateBookmark,
  onCreateNote,
  onAddImage,
  onAddVideo,
  onDelete,
  onMove,
  onOpen,
  onCopyImage,
  onDownloadImage,
  onRename,
  onShare,
  onResetSizes,
  onSetNoteColor,
}: WorkspaceContextMenuProps) {
  const ids = [...selectedIds]
  const video = selectedImage !== null && isVideo(selectedImage)
  return (
    <ContextMenuContent>
      {/* Right-click carries an explicit location, so these place at the cursor
          rather than using the sidebar's automatic slot placement. */}
      {mode === "home" ? (
        <ContextMenuItem onClick={() => onCreateFolder(contextPoint)}>
          <FolderSimpleIcon weight="regular" />
          New folder
        </ContextMenuItem>
      ) : (
        <ContextMenuItem onClick={() => onCreateBookmark(contextPoint)}>
          <LinkIcon weight="regular" />
          Add bookmark
        </ContextMenuItem>
      )}
      <ContextMenuItem onClick={() => onCreateNote(contextPoint)}>
        <NoteBlankIcon weight="regular" />
        New note
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onAddImage(contextPoint)}>
        <ImageIcon weight="regular" />
        Add image
      </ContextMenuItem>
      <ContextMenuItem onClick={() => onAddVideo(contextPoint)}>
        <VideoCameraIcon weight="regular" />
        Add video
      </ContextMenuItem>
      <ContextMenuSeparator />
      {selectedNotes.length > 0 ? (
        <>
          <div className="px-2 py-1.5">
            <p className="mb-2 text-[11px] font-medium text-ink-muted">
              Note color
            </p>
            <NoteColorChoices
              size="large"
              onSelect={(color) =>
                onSetNoteColor(
                  selectedNotes.map((item) => item.id),
                  color
                )
              }
            />
          </div>
          <ContextMenuSeparator />
        </>
      ) : null}
      <ContextMenuItem
        disabled={!selectedOpenable}
        onClick={() => {
          const id = ids[0]
          if (id) onOpen(id)
        }}
      >
        <ArrowSquareOutIcon weight="regular" />
        {selectedImage ? (video ? "Play video" : "View image") : "Open"}
      </ContextMenuItem>
      {selectedImage ? (
        <>
          {video ? null : (
            <ContextMenuItem onClick={() => onCopyImage(selectedImage)}>
              <CopySimpleIcon weight="regular" />
              Copy image
            </ContextMenuItem>
          )}
          {selectedImage.videoUrl ? null : (
            <ContextMenuItem onClick={() => onDownloadImage(selectedImage)}>
              <DownloadSimpleIcon weight="regular" />
              Download {video ? "video" : "image"}
            </ContextMenuItem>
          )}
        </>
      ) : null}
      <ContextMenuItem
        disabled={!selectedRenamable}
        onClick={() => {
          const id = ids[0]
          if (id) onRename(id)
        }}
      >
        <PencilSimpleIcon weight="regular" />
        {mode === "home" ? "Edit folder" : "Rename"}
      </ContextMenuItem>
      {mode === "home" ? (
        <ContextMenuItem
          disabled={!canShare}
          onClick={() => {
            const id = ids[0]
            if (id) onShare(id)
          }}
        >
          <ShareNetworkIcon weight="regular" />
          Share
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem disabled={!canMove} onClick={onMove}>
        <ArrowBendUpRightIcon weight="regular" />
        Move to…
      </ContextMenuItem>
      <ContextMenuItem
        disabled={ids.length === 0}
        onClick={() => onResetSizes(ids)}
      >
        <CornersInIcon weight="regular" />
        Reset size
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        disabled={ids.length === 0}
        onClick={() => onDelete(ids)}
      >
        <TrashIcon weight="regular" />
        Delete
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
