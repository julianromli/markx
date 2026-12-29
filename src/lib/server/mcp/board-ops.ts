import { nanoid } from "nanoid"

import {
  describeContents,
  findItem,
  folderContents,
  parseBookmarkUrl,
} from "@/lib/markx/board-items"
import {
  applyBookmarkMetadata,
  buildOptimisticBookmark,
} from "@/lib/markx/bookmark-meta"
import {
  BOOKMARK_SIZE,
  FOLDER_SIZE,
  MIN_BOOKMARK_SIZE,
  MIN_IMAGE_SIZE,
  MIN_NOTE_SIZE,
  NOTE_SIZE,
  fitImageToWidth,
  getBoardItemRect,
  intersects,
} from "@/lib/markx/geometry"
import type { BoardItemModel } from "@/lib/markx/geometry"
import { sharedAssetUrl } from "@/lib/markx/image-urls"
import { noteHtmlToText } from "@/lib/markx/note-text"
import { DEFAULT_FOLDER_COLOR, nextZ } from "@/lib/markx/state"
import type {
  BoardImage,
  Bookmark,
  Folder,
  FolderColor,
  LinkMetadata,
  MarkxState,
  Note,
} from "@/lib/markx/types"
import { isVideo, videoProvider } from "@/lib/markx/video"
import { selectWorkspaceItems } from "@/lib/markx/workspace-items"
import type { WorkspaceLocation } from "@/lib/markx/workspace-items"
import { ToolError } from "@/lib/server/mcp/tool-error"

/**
 * Pure board edits behind the MCP tools. Each takes a workspace state and
 * returns a new one, so the transaction in `board-store.server.ts` is the
 * only place that touches the database.
 */

type Size = { width: number; height: number }
type Point = { x?: number; y?: number }

export function toLocation(folderId: string | null): WorkspaceLocation {
  return folderId == null ? { mode: "home" } : { mode: "folder", folderId }
}

function findFolder(state: MarkxState, folderId: string): Folder {
  const folder = state.folders.find((item) => item.id === folderId)
  if (!folder) {
    throw new ToolError(
      `No folder with id "${folderId}". Call list_folders to get valid ids.`
    )
  }
  return folder
}

/** A folder with its own canvas, so not a shortcut to someone else's board. */
export function requireFolder(state: MarkxState, folderId: string): Folder {
  const folder = findFolder(state, folderId)
  if (folder.shortcutTo) {
    throw new ToolError(
      `Folder "${folder.name}" is a shortcut to someone else's board. Use board_id "${folder.shortcutTo}" instead of folder_id.`
    )
  }
  return folder
}

/**
 * The canvas a tool call is about: null for Home. A shared board is a single
 * folder, so there the board decides and `folder_id` is not needed.
 */
export function resolveFolderId(
  state: MarkxState,
  args: { folder_id?: string | null; board_id?: string }
): string | null {
  if (!args.board_id) return args.folder_id ?? null
  const folder = state.folders.at(0)
  if (!folder) {
    throw new ToolError("The owner deleted the folder behind this board.")
  }
  if (args.folder_id && args.folder_id !== folder.id) {
    throw new ToolError(
      "A shared board is a single folder. Leave folder_id out when using board_id."
    )
  }
  return folder.id
}

export function requireItem(state: MarkxState, id: string): BoardItemModel {
  const item = findItem(state, id)
  if (!item) {
    throw new ToolError(
      `No item with id "${id}". Call list_items or search to get valid ids.`
    )
  }
  return item
}

const GRID_COLUMNS = 3
const GRID_GAP = 24

/**
 * First free cell of a loose three-column grid. An agent has no viewport to
 * aim at, and one long column gets unwieldy after a few items. A given `x` or
 * `y` is kept, and the search runs along the other axis.
 */
function place(
  state: MarkxState,
  location: WorkspaceLocation,
  size: Size,
  { x, y }: Point
): { x: number; y: number } {
  if (x != null && y != null) return { x, y }
  const occupied = selectWorkspaceItems(state, location).map(getBoardItemRect)
  const stepX = size.width + GRID_GAP
  const stepY = size.height + GRID_GAP
  const columns = y != null ? Infinity : x != null ? 1 : GRID_COLUMNS
  for (let row = 0; ; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const spot = { x: x ?? column * stepX, y: y ?? row * stepY }
      if (!occupied.some((rect) => intersects({ ...spot, ...size }, rect))) {
        return spot
      }
    }
  }
}

export function addFolder(
  state: MarkxState,
  input: { name: string; color?: FolderColor; shortcutTo?: string } & Point
): { state: MarkxState; folder: Folder } {
  const { z, zCounter } = nextZ(state)
  const folder: Folder = {
    id: nanoid(),
    name: input.name,
    ...(input.color && { color: input.color }),
    ...(input.shortcutTo && { shortcutTo: input.shortcutTo }),
    ...place(state, { mode: "home" }, FOLDER_SIZE, input),
    z,
  }
  return {
    folder,
    state: {
      ...state,
      zCounter,
      hasOnboarded: true,
      folders: [...state.folders, folder],
    },
  }
}

export function addBookmark(
  state: MarkxState,
  input: { folderId: string; url: string; title?: string } & Point
): { state: MarkxState; bookmark: Bookmark } {
  requireFolder(state, input.folderId)
  const parsed = parseBookmarkUrl(input.url)
  if (!parsed.ok) throw new ToolError(`"${input.url}": ${parsed.reason}`)
  const { z, zCounter } = nextZ(state)
  const built = buildOptimisticBookmark({
    id: nanoid(),
    folderId: input.folderId,
    url: input.url,
    ...place(state, toLocation(input.folderId), BOOKMARK_SIZE, input),
    z,
    highlight: true,
  })
  if (!built) throw new ToolError(`"${input.url}" is not a valid link.`)
  const bookmark = input.title ? { ...built, title: input.title } : built
  return {
    bookmark,
    state: {
      ...state,
      zCounter,
      hasOnboarded: true,
      bookmarks: [...state.bookmarks, bookmark],
    },
  }
}

/** Title a bookmark has before anyone (page metadata or the user) named it. */
function hostTitle(url: string): string {
  const parsed = parseBookmarkUrl(url)
  return parsed.ok ? parsed.host.replace(/^www\./, "") : url
}

/**
 * Apply scraped metadata. A title someone chose is kept; only the hostname
 * placeholder is replaced. `null` marks a failed scrape.
 */
export function applyMetadata(
  state: MarkxState,
  metadata: ReadonlyMap<string, LinkMetadata | null>
): MarkxState {
  return {
    ...state,
    bookmarks: state.bookmarks.map((bookmark) => {
      if (!metadata.has(bookmark.id)) return bookmark
      const meta = metadata.get(bookmark.id)
      if (!meta) return { ...bookmark, enrichStatus: "done" as const }
      const enriched = applyBookmarkMetadata(bookmark, meta)
      return bookmark.title === hostTitle(bookmark.url)
        ? enriched
        : { ...enriched, title: bookmark.title }
    }),
  }
}

export type NoteStyle = Partial<Pick<Note, "color" | "font" | "fontSize">>

export function addNote(
  state: MarkxState,
  input: { folderId: string | null; content: string; style: NoteStyle } & Point
): { state: MarkxState; note: Note } {
  if (input.folderId != null) requireFolder(state, input.folderId)
  const { z, zCounter } = nextZ(state)
  const note: Note = {
    id: nanoid(),
    folderId: input.folderId,
    content: input.content,
    color: input.style.color ?? "yellow",
    font: input.style.font ?? "sans",
    fontSize: input.style.fontSize ?? "m",
    ...place(state, toLocation(input.folderId), NOTE_SIZE, input),
    z,
  }
  return {
    note,
    state: {
      ...state,
      zCounter,
      hasOnboarded: true,
      notes: [...state.notes, note],
    },
  }
}

export function editNote(
  state: MarkxState,
  id: string,
  change: { content?: string; append?: string; style: NoteStyle }
): { state: MarkxState; note: Note } {
  const item = requireItem(state, id)
  if (item.kind !== "note") throw new ToolError(`"${id}" is not a note.`)
  const note: Note = {
    ...item.data,
    color: change.style.color ?? item.data.color,
    font: change.style.font ?? item.data.font,
    fontSize: change.style.fontSize ?? item.data.fontSize,
    content: (change.content ?? item.data.content) + (change.append ?? ""),
  }
  return {
    note,
    state: {
      ...state,
      notes: state.notes.map((entry) => (entry.id === id ? note : entry)),
    },
  }
}

/** Add an image or a video; both live in `images`. */
export function addImage(
  state: MarkxState,
  input: Pick<
    BoardImage,
    | "folderId"
    | "imageId"
    | "mime"
    | "naturalWidth"
    | "naturalHeight"
    | "videoUrl"
    | "posterUrl"
    | "title"
  > &
    Point
): { state: MarkxState; image: BoardImage } {
  if (input.folderId != null) requireFolder(state, input.folderId)
  const { z, zCounter } = nextZ(state)
  const size = fitImageToWidth(input.naturalWidth, input.naturalHeight)
  const image: BoardImage = {
    id: nanoid(),
    folderId: input.folderId,
    imageId: input.imageId,
    mime: input.mime,
    naturalWidth: input.naturalWidth,
    naturalHeight: input.naturalHeight,
    ...(input.videoUrl ? { videoUrl: input.videoUrl } : {}),
    ...(input.posterUrl ? { posterUrl: input.posterUrl } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...place(state, toLocation(input.folderId), size, input),
    z,
  }
  return {
    image,
    state: {
      ...state,
      zCounter,
      hasOnboarded: true,
      images: [...state.images, image],
    },
  }
}

export function renameItem(
  state: MarkxState,
  id: string,
  name: string
): MarkxState {
  const item = requireItem(state, id)
  if (item.kind === "folder") {
    if (item.data.shortcutTo) {
      throw new ToolError(
        "A shortcut has the name of the board it opens, so it cannot be renamed."
      )
    }
    return {
      ...state,
      folders: state.folders.map((f) => (f.id === id ? { ...f, name } : f)),
    }
  }
  if (item.kind === "bookmark") {
    return {
      ...state,
      bookmarks: state.bookmarks.map((b) =>
        b.id === id ? { ...b, title: name } : b
      ),
    }
  }
  throw new ToolError(
    `Only folders and bookmarks have a name; "${id}" is ${item.kind === "note" ? "a note (use update_note)" : "an image or a video"}.`
  )
}

export function setFolderColor(
  state: MarkxState,
  ids: readonly string[],
  color: FolderColor
): MarkxState {
  for (const id of ids) findFolder(state, id)
  const chosen = new Set(ids)
  return {
    ...state,
    folders: state.folders.map((f) => (chosen.has(f.id) ? { ...f, color } : f)),
  }
}

export type LayoutChange = {
  id: string
  width?: number
  height?: number
  resetSize?: boolean
  bringToFront?: boolean
} & Point

function resize(
  item: BoardItemModel,
  change: LayoutChange
): Partial<Size> | null {
  if (change.resetSize) {
    if (change.width != null || change.height != null) {
      throw new ToolError("Use either reset_size or width/height, not both.")
    }
    return { width: undefined, height: undefined }
  }
  if (change.width == null && change.height == null) return null
  if (item.kind === "folder") throw new ToolError("Folders have a fixed size.")

  const current = getBoardItemRect(item)
  if (item.kind === "image") {
    // Images keep their aspect ratio, as they do on the canvas.
    const ratio = item.data.naturalWidth / item.data.naturalHeight
    const width = Math.max(
      change.width ?? (change.height ?? 0) * ratio,
      MIN_IMAGE_SIZE.width,
      MIN_IMAGE_SIZE.height * ratio
    )
    return { width: Math.round(width), height: Math.round(width / ratio) }
  }
  const min = item.kind === "note" ? MIN_NOTE_SIZE : MIN_BOOKMARK_SIZE
  return {
    width: Math.max(change.width ?? current.width, min.width),
    height: Math.max(change.height ?? current.height, min.height),
  }
}

export function applyLayout(
  state: MarkxState,
  changes: readonly LayoutChange[]
): MarkxState {
  let next = state
  for (const change of changes) {
    const item = requireItem(next, change.id)
    const patch = {
      ...(change.x != null ? { x: change.x } : {}),
      ...(change.y != null ? { y: change.y } : {}),
      ...(item.kind === "folder" && change.resetSize
        ? {}
        : resize(item, change)),
      ...(change.bringToFront ? { z: next.zCounter + 1 } : {}),
    }
    const apply = <T extends { id: string }>(items: T[]): T[] =>
      items.map((entry) =>
        entry.id === change.id ? { ...entry, ...patch } : entry
      )
    next = {
      ...next,
      zCounter: change.bringToFront ? next.zCounter + 1 : next.zCounter,
      folders: apply(next.folders),
      bookmarks: apply(next.bookmarks),
      notes: apply(next.notes),
      images: apply(next.images),
    }
  }
  return next
}

/* ------------------------------------------------------------------ */
/* What the model sees                                                 */

const NOTE_PREVIEW_LENGTH = 280

/** Mirrored previews are stored as same-origin paths. */
function absolute(url: string | undefined, origin: string): string | undefined {
  return url ? new URL(url, origin).href : undefined
}

export function describeItem(
  state: MarkxState,
  item: BoardItemModel,
  options: {
    origin: string
    full?: boolean
    /** Read through this share link, so its images have a public address. */
    shareToken?: string
  }
): Record<string, unknown> {
  const { x, y, width, height } = getBoardItemRect(item)
  const rect = { x, y, width, height }
  switch (item.kind) {
    case "folder":
      return {
        id: item.id,
        kind: "folder",
        name: item.data.name,
        color: item.data.color ?? DEFAULT_FOLDER_COLOR,
        contents: item.data.shortcutTo
          ? "Shortcut to someone else's board"
          : describeContents(folderContents(state, item.id)),
        ...(item.data.shortcutTo ? { board_id: item.data.shortcutTo } : {}),
        url: item.data.shortcutTo
          ? `${options.origin}/b/${item.data.shortcutTo}`
          : `${options.origin}/folder/${item.id}`,
        x,
        y,
      }
    case "bookmark":
      return {
        id: item.id,
        kind: "bookmark",
        folder_id: item.data.folderId,
        title: item.data.title,
        url: item.data.url,
        description: item.data.description,
        ...(options.full
          ? { preview_image: absolute(item.data.imageUrl, options.origin) }
          : { has_preview: Boolean(item.data.imageUrl) }),
        ...rect,
      }
    case "note": {
      const text = noteHtmlToText(item.data.content)
      const cut = !options.full && text.length > NOTE_PREVIEW_LENGTH
      return {
        id: item.id,
        kind: "note",
        folder_id: item.data.folderId,
        text: cut ? `${text.slice(0, NOTE_PREVIEW_LENGTH)}…` : text,
        ...(cut ? { truncated: true } : {}),
        ...(options.full ? { html: item.data.content } : {}),
        color: item.data.color,
        font: item.data.font,
        font_size: item.data.fontSize,
        ...rect,
      }
    }
    case "image":
      if (isVideo(item.data)) {
        const { videoUrl } = item.data
        const provider = videoUrl ? videoProvider(videoUrl) : null
        return {
          id: item.id,
          kind: "video",
          folder_id: item.data.folderId,
          title: item.data.title,
          // An uploaded file comes from get_video, which makes its link.
          ...(videoUrl
            ? { source_url: videoUrl, provider }
            : { mime: item.data.mime }),
          natural_width: item.data.naturalWidth,
          natural_height: item.data.naturalHeight,
          ...rect,
        }
      }
      return {
        id: item.id,
        kind: "image",
        folder_id: item.data.folderId,
        mime: item.data.mime,
        natural_width: item.data.naturalWidth,
        natural_height: item.data.naturalHeight,
        ...(options.shareToken
          ? {
              image_url: absolute(
                sharedAssetUrl(options.shareToken, item.data.imageId),
                options.origin
              ),
            }
          : {}),
        ...rect,
      }
  }
}

function allItems(state: MarkxState): BoardItemModel[] {
  return [
    ...selectWorkspaceItems(state, { mode: "home" }),
    ...state.folders.flatMap((folder) =>
      selectWorkspaceItems(state, { mode: "folder", folderId: folder.id })
    ),
  ]
}

/** Every query word must appear, like the in-app search. */
export function searchItems(
  state: MarkxState,
  query: string,
  kind?: BoardItemModel["kind"]
): BoardItemModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return allItems(state).filter((item) => {
    if (kind && item.kind !== kind) return false
    const text =
      item.kind === "folder"
        ? item.data.name
        : item.kind === "bookmark"
          ? [item.data.title, item.data.url, item.data.description].join(" ")
          : item.kind === "note"
            ? noteHtmlToText(item.data.content)
            : item.data.videoUrl
              ? [item.data.title, item.data.videoUrl].join(" ")
              : null
    if (text == null) return false
    const haystack = text.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

/** Accept a full `/s/<token>` link, or just its random code or custom name. */
export function parseShareToken(input: string): string {
  const trimmed = input.trim()
  const token = /\/s\/([^/?#]+)/.exec(trimmed)?.[1] ?? trimmed
  if (!/^[\w-]{3,64}$/.test(token)) {
    throw new ToolError(
      "That is not a markx share link. Expected something like https://markx.app/s/<token>."
    )
  }
  return token
}
