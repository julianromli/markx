import { createMediaPath, serveStoredObject } from "@/lib/server/media.server"
import { findSharedBoardImageByToken } from "@/lib/server/shared-board.server"

/** As long as browsers may keep an image after its link is turned off. */
const VIDEO_LINK_TTL_S = 60 * 60

/**
 * Match `/s/:token/asset/:imageId` and return the parsed parts, or null when
 * the path is not a shared-board asset request.
 */
export function parseSharedBoardAssetPath(pathname: string): {
  token: string
  imageId: string
} | null {
  const segments = pathname.split("/").filter(Boolean)
  if (segments.length !== 4) return null
  if (segments[0] !== "s" || segments[2] !== "asset") return null
  const token = segments[1]
  const imageId = segments[3]
  if (!token || !imageId) return null
  try {
    return {
      token: decodeURIComponent(token),
      imageId: decodeURIComponent(imageId),
    }
  } catch {
    return null
  }
}

/**
 * Serve a shared-board image asset by share token. No login required — the
 * token (view or edit) grants read access while either toggle is on.
 *
 * Browsers keep a copy for an hour, then revalidate by ETag. That bounds how
 * long an image outlives its link, and keeps shared caches out of it.
 */
export async function serveSharedBoardAsset(
  request: Request,
  env: Env
): Promise<Response | null> {
  const url = new URL(request.url)
  const parsed = parseSharedBoardAssetPath(url.pathname)
  if (!parsed) return null

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 })
  }

  const image = await findSharedBoardImageByToken(parsed.token, parsed.imageId)
  // A player asks for a video in many small ranges. Sending it to a temporary
  // link means only the first of them reaches the database.
  if (image?.mime.startsWith("video/")) {
    const path = await createMediaPath(image, VIDEO_LINK_TTL_S)
    return new Response(null, {
      status: 302,
      headers: { Location: path, "Cache-Control": "no-store" },
    })
  }

  return serveStoredObject(request, env, image, {
    "Cache-Control": "private, max-age=3600",
  })
}
