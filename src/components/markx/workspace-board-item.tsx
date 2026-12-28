import { memo } from "react"

import { BookmarkCard } from "./bookmark-card"
import { FolderIcon } from "./folder-icon"
import { ImageCard } from "./image-card"
import { NoteCard } from "./note-card"
import { SimpleCard } from "./simple-card"
import { VideoCard } from "./video-card"

import type { BoardItemModel } from "@/lib/markx/geometry"
import type { Note } from "@/lib/markx/types"
import { isPlayable } from "@/lib/markx/video"

type WorkspaceBoardItemProps = {
  item: BoardItemModel
  selected: boolean
  /** Cheap stand-in for a card seen from far away. */
  simple?: boolean
  /** True while this item is being dragged or resized on the board. */
  interacting?: boolean
  /** True while this item's note editor is open. */
  editing: boolean
  /** Contents label shown on folder tiles (home board only). */
  folderContentsLabel?: string
  /** Show the "shared" badge on a folder tile. */
  shared?: boolean
  /** Read-only board (shared view): notes scroll, nothing is dragged. */
  readOnly?: boolean
  /** Set for guests: copying a note's text asks them to log in instead. */
  onLogInToCopy?: () => void
  onCommitNote: (id: string, content: string, session: string) => void
  onExitNoteEdit: () => void
  onNoteStyleChange: (
    id: string,
    style: Partial<Pick<Note, "color" | "font" | "fontSize">>
  ) => void
}

/**
 * Memoized so board gestures (drag/resize re-render the whole board per
 * frame) and unrelated store commits don't re-render every card. Item
 * wrappers are rebuilt by selectors on each state change, so the comparator
 * keys on the stable `data` entity reference instead of the wrapper.
 */
export const WorkspaceBoardItem = memo(
  function WorkspaceBoardItem({
    item,
    selected,
    simple = false,
    interacting = false,
    editing,
    folderContentsLabel = "Empty",
    shared = false,
    readOnly = false,
    onLogInToCopy,
    onCommitNote,
    onExitNoteEdit,
    onNoteStyleChange,
  }: WorkspaceBoardItemProps) {
    if (item.kind === "folder") {
      return (
        <FolderIcon
          name={item.data.name}
          color={item.data.color}
          contents={folderContentsLabel}
          selected={selected}
          shared={shared}
        />
      )
    }
    // Before the simple cards: a video plays on hover at every zoom.
    if (item.kind === "image" && isPlayable(item.data)) {
      return (
        <VideoCard
          media={item.data}
          selected={selected}
          interacting={interacting}
          simple={simple}
        />
      )
    }
    if (simple) return <SimpleCard item={item} selected={selected} />
    if (item.kind === "note") {
      return (
        <NoteCard
          note={item.data}
          selected={selected}
          editing={editing}
          readOnly={readOnly}
          onLogInToCopy={onLogInToCopy}
          onCommit={(content, session) =>
            onCommitNote(item.id, content, session)
          }
          onExitEdit={onExitNoteEdit}
          onStyleChange={(style) => onNoteStyleChange(item.id, style)}
        />
      )
    }
    if (item.kind === "image") {
      return <ImageCard image={item.data} selected={selected} />
    }
    return (
      <BookmarkCard
        bookmark={item.data}
        selected={selected}
        interacting={interacting}
      />
    )
  },
  (prev, next) =>
    prev.item.kind === next.item.kind &&
    prev.item.data === next.item.data &&
    prev.selected === next.selected &&
    prev.simple === next.simple &&
    prev.interacting === next.interacting &&
    prev.editing === next.editing &&
    prev.shared === next.shared &&
    prev.readOnly === next.readOnly &&
    prev.onLogInToCopy === next.onLogInToCopy &&
    prev.folderContentsLabel === next.folderContentsLabel &&
    prev.onCommitNote === next.onCommitNote &&
    prev.onExitNoteEdit === next.onExitNoteEdit &&
    prev.onNoteStyleChange === next.onNoteStyleChange
)
