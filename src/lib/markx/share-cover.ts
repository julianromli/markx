import { describeContents, folderContents } from "./board-items"
import type { BoardImage, FolderColor, MarkxState } from "./types"
import { isVideo } from "./video"

/**
 * The link preview of a shared board: which pictures it shows, and in which
 * of the two styles. "board" is a tilted grid of cards that needs a full set;
 * "folder" is an open folder that works with a single picture.
 */
export const SHARE_COVER_STYLES = ["board", "folder"] as const
export type ShareCoverStyle = (typeof SHARE_COVER_STYLES)[number]

export const SHARE_COVER_WIDTH = 1200
export const SHARE_COVER_HEIGHT = 630

/** Raise this when the design changes, so stored covers are drawn again. */
export const SHARE_COVER_DESIGN = 1

/** Pictures the "board" style needs, and the most any style uses. */
export const MIN_BOARD_PICTURES = 6
const MAX_PICTURES = 8

export type ShareCoverPicture = {
  /** An uploaded image's asset id, or a stored bookmark preview's path. */
  source: { assetId: string } | { previewPath: string }
  /** Width divided by height. */
  ratio: number
}

export type ShareCover = {
  title: string
  /** For example "12 bookmarks, 6 images". */
  summary: string
  pictures: ShareCoverPicture[]
  /** Left out for blue, so covers drawn before colors existed stay valid. */
  folderColor?: Exclude<FolderColor, "blue">
}

const OG_IMAGE_RATIO = 1200 / 630

/** Long page screenshots and thin strips crop badly, so they go last. */
const cropsWell = (ratio: number) => ratio >= 0.6 && ratio <= 2.4

/** Pictures still hosted on another site may be gone or blocked. */
const isStoredPreview = (url: string | undefined): url is string =>
  url?.startsWith("/api/og-preview/") ?? false

/** The still picture of an image or video, if markx stores one. */
function stillOf(media: BoardImage): ShareCoverPicture["source"] | null {
  if (media.thumbId) return { assetId: media.thumbId }
  if (!isVideo(media)) return { assetId: media.imageId }
  return isStoredPreview(media.posterUrl)
    ? { previewPath: media.posterUrl }
    : null
}

/**
 * Choose what a board's preview shows. Notes are only counted: their text can
 * be private, and previews stay in other sites' caches after unsharing.
 */
export function shareCover(slice: MarkxState, title: string): ShareCover {
  const candidates = [
    ...slice.images.flatMap((media) => {
      const source = stillOf(media)
      const ratio = media.naturalWidth / media.naturalHeight || 1
      return source ? { x: media.x, y: media.y, source, ratio } : []
    }),
    ...slice.bookmarks.flatMap((bookmark) =>
      isStoredPreview(bookmark.imageUrl)
        ? {
            x: bookmark.x,
            y: bookmark.y,
            source: { previewPath: bookmark.imageUrl },
            ratio: OG_IMAGE_RATIO,
          }
        : []
    ),
  ]
  candidates.sort(
    (a, b) =>
      Number(cropsWell(b.ratio)) - Number(cropsWell(a.ratio)) ||
      a.y - b.y ||
      a.x - b.x
  )

  const pictures = new Map<string, ShareCoverPicture>()
  for (const { source, ratio } of candidates) {
    if (pictures.size === MAX_PICTURES) break
    const key = JSON.stringify(source)
    if (!pictures.has(key)) pictures.set(key, { source, ratio })
  }

  const folder = slice.folders.at(0)
  return {
    title,
    summary: folder ? describeContents(folderContents(slice, folder.id)) : "",
    pictures: [...pictures.values()],
    ...(folder?.color &&
      folder.color !== "blue" && { folderColor: folder.color }),
  }
}

/** Styles that look right with this many pictures. */
export function availableCoverStyles(pictureCount: number): ShareCoverStyle[] {
  if (pictureCount >= MIN_BOARD_PICTURES) return [...SHARE_COVER_STYLES]
  return pictureCount > 0 ? ["folder"] : []
}

/** The owner's pick, or the next best while the board is too small for it. */
export function resolveCoverStyle(
  picked: string,
  pictureCount: number
): ShareCoverStyle | null {
  const available = availableCoverStyles(pictureCount)
  return available.find((style) => style === picked) ?? available.at(0) ?? null
}

/** `style` asks for one style, as the picker does; otherwise the owner's pick. */
export function shareCoverPath(
  token: string,
  version: string,
  style?: ShareCoverStyle
): string {
  const query = new URLSearchParams({ v: version, ...(style && { style }) })
  return `/s/${encodeURIComponent(token)}/og?${query}`
}
