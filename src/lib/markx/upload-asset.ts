import { MAX_IMAGE_BYTES } from "./image-limits"
import type { UploadResult } from "./sync"

/**
 * Store a file on the server. With `boardId` it is for that shared board, and
 * goes to the storage of the board's owner.
 */
export async function uploadAsset(input: {
  imageId: string
  mime: string
  blob: Blob
  boardId?: string
}): Promise<UploadResult> {
  const { imageId, mime, blob, boardId } = input
  if (mime.startsWith("video/") && blob.size > MAX_IMAGE_BYTES) {
    const { uploadLargeVideo } = await import("./video-upload")
    return uploadLargeVideo(input)
  }
  const { uploadImageAsset } = await import("@/lib/server/assets")
  // Multipart carries the raw bytes: no base64 inflation, no JSON parse.
  const data = new FormData()
  data.set("imageId", imageId)
  if (boardId) data.set("boardId", boardId)
  data.set("file", new File([blob], imageId, { type: mime }))
  return uploadImageAsset({ data })
}
