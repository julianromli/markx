import { findSharedBoardImageByToken } from "@/lib/server/shared-board.server"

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

function isObjectBody(object: R2Object): object is R2ObjectBody {
  return "body" in object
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
  const object = image
    ? await env.MARKX_BUCKET.get(image.objectKey, { onlyIf: request.headers })
    : null
  if (!image || !object) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    })
  }

  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType ?? image.mime,
    "Cache-Control": "private, max-age=3600",
    ETag: object.httpEtag,
    "X-Content-Type-Options": "nosniff",
    // Originals are stored as uploaded and an SVG can carry scripts. `<img>`
    // never runs them; this covers opening the URL directly.
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  })

  // R2 leaves the body out when the browser's copy is still current.
  if (!isObjectBody(object)) return new Response(null, { status: 304, headers })

  return new Response(request.method === "HEAD" ? null : object.body, {
    headers,
  })
}
