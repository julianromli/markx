import { getAuthToken } from "@/lib/auth/session"

import type { UploadResult } from "./sync"
import { VIDEO_UPLOAD_PATH } from "./video"

/** Send a large video as the raw request body; see `media-route.ts`. */
export async function uploadLargeVideo(input: {
  imageId: string
  mime: string
  blob: Blob
  boardId?: string
}): Promise<UploadResult> {
  const token = await getAuthToken()
  const board = input.boardId
    ? `?board=${encodeURIComponent(input.boardId)}`
    : ""
  const response = await fetch(
    `${VIDEO_UPLOAD_PATH}${encodeURIComponent(input.imageId)}${board}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": input.mime,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: input.blob,
    }
  )
  // Errors before the upload starts are plain text.
  return response.json<UploadResult>().catch(() => ({
    ok: response.ok,
    ...(response.status === 403 ? { reason: "not_editor" } : {}),
  }))
}
