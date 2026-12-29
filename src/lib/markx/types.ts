export type FolderColor =
  "blue" | "green" | "yellow" | "orange" | "red" | "pink" | "purple"

export type Folder = {
  id: string
  name: string
  /** Absent on folders made before colors existed; those are blue. */
  color?: FolderColor
  /**
   * Set on a shortcut to someone else's shared board: the path that opens it,
   * `/s/<link>` or, for an editor, `/b/<board>`. Such a folder has no content.
   */
  shortcutTo?: string
  x: number
  y: number
  z: number
}

export type BookmarkEnrichStatus = "pending" | "done"

export type Bookmark = {
  id: string
  folderId: string
  url: string
  title: string
  description?: string
  imageUrl?: string
  faviconUrl?: string
  /** Transient UI flag while background OG enrich is in flight. */
  enrichStatus?: BookmarkEnrichStatus
  x: number
  y: number
  z: number
  width?: number
  height?: number
  /** One-shot pulse when the folder next opens (e.g. extension save). */
  highlight?: boolean
}

export type NoteColor =
  "yellow" | "blue" | "pink" | "green" | "orange" | "purple"

export type NoteFont = "sans" | "serif" | "mono" | "hand"

export type NoteSize = "s" | "m" | "l" | "xl"

export type Note = {
  id: string
  folderId: string | null
  content: string
  color: NoteColor
  font: NoteFont
  fontSize: NoteSize
  x: number
  y: number
  z: number
  width?: number
  height?: number
}

/**
 * An image, a GIF, or a video. Videos share this type and `MarkxState.images`
 * so that sync, undo, sharing, and deletes treat all media the same way. Keep
 * the fields flat: merges compare them one by one, by value.
 */
export type BoardImage = {
  id: string
  folderId: string | null
  /**
   * Asset id of the untouched original. Used by view, copy, and download.
   * Empty for a video that plays from `videoUrl`.
   */
  imageId: string
  /**
   * Asset id of the compressed preview the board renders. Absent when the
   * original is already light, animated, or older than this field; the
   * original is rendered then.
   */
  thumbId?: string
  /**
   * Asset id of a short, silent, compressed video of an uploaded video or GIF.
   * The board plays it on hover. Absent until the browser has made it.
   */
  clipId?: string
  /** Where a linked video plays from: YouTube, Vimeo, a file URL, and so on. */
  videoUrl?: string
  /** Still image of a linked video. */
  posterUrl?: string
  title?: string
  /** `video/*` for uploaded videos, {@link LINKED_VIDEO_MIME} for links. */
  mime: string
  naturalWidth: number
  naturalHeight: number
  x: number
  y: number
  z: number
  width?: number
  height?: number
}

export type MarkxState = {
  folders: Folder[]
  bookmarks: Bookmark[]
  notes: Note[]
  images: BoardImage[]
  hasOnboarded: boolean
  zCounter: number
}

export type BoardItem =
  | { kind: "folder"; data: Folder }
  | { kind: "bookmark"; data: Bookmark }
  | { kind: "note"; data: Note }
  | { kind: "image"; data: BoardImage }

export type LinkMetadata = {
  title: string
  description?: string
  imageUrl?: string
  faviconUrl?: string
}
