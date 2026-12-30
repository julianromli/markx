import { nanoid } from "nanoid"

import { reportSyncFailure } from "@/lib/analytics"
import { cacheImageUrl } from "./image-urls"
import type { PreparedImage } from "./images"
import { nextZ } from "./state"
import type { BoardImage, Bookmark, MarkxState, Note } from "./types"
import { uploadAsset } from "./upload-asset"
import type { LinkedVideo } from "./videos"

type New<T extends { z: number }> = Omit<T, "z">

/** Put a new item on top of everything else on the board. */
export function addToBoard(
  state: MarkxState,
  item:
    | { kind: "notes"; data: New<Note> }
    | { kind: "bookmarks"; data: New<Bookmark> }
    | { kind: "images"; data: New<BoardImage> }
): MarkxState {
  const { z, zCounter } = nextZ(state)
  return {
    ...state,
    zCounter,
    [item.kind]: [...state[item.kind], { ...item.data, z }],
  }
}

/** Its message is shown to the user as is. */
export class UploadRefused extends Error {}

const REFUSALS: Partial<Record<string, string>> = {
  storage_full: "The storage of this board's owner is full.",
  not_editor: "You can no longer edit this board.",
}

/**
 * Store a picture or video for a shared board, before it goes on the board.
 * There is no queue as for the user's own files: these belong to someone else,
 * and an item without its file would stay broken for everyone.
 */
export async function storeForBoard(
  boardId: string,
  { original, preview, ...meta }: PreparedImage | LinkedVideo
): Promise<Omit<BoardImage, "id" | "folderId" | "x" | "y" | "z">> {
  const imageId = original ? nanoid() : ""
  const thumbId = preview ? nanoid() : undefined
  for (const [id, blob, mime] of [
    [imageId, original, meta.mime],
    [thumbId, preview, preview?.type],
  ] as const) {
    if (!id || !blob || !mime) continue
    const result = await uploadAsset({
      imageId: id,
      mime,
      blob,
      boardId,
    }).catch((error: unknown) => {
      reportSyncFailure("upload", error)
      throw error
    })
    if (!result.ok) {
      const refusal = REFUSALS[result.reason ?? ""]
      if (refusal) throw new UploadRefused(refusal)
      reportSyncFailure("upload")
      throw new Error("The upload failed")
    }
    // This tab shows the file without loading it back.
    cacheImageUrl(id, blob)
  }
  return { ...meta, imageId, ...(thumbId ? { thumbId } : {}) }
}
