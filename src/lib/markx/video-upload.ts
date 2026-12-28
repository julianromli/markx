import { getAuthToken } from "@/lib/auth/session"

import { VIDEO_UPLOAD_PATH } from "./video"

/** Send a large video as the raw request body; see `media-route.ts`. */
export async function uploadLargeVideo(input: {
  imageId: string
  mime: string
  blob: Blob
}): Promise<{ ok: boolean }> {
  const token = await getAuthToken()
  const response = await fetch(
    `${VIDEO_UPLOAD_PATH}${encodeURIComponent(input.imageId)}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": input.mime,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: input.blob,
    }
  )
  return { ok: response.ok }
}
