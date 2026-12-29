import type { StoredAsset } from "@/lib/server/assets.server"
import {
  edgeCacheKey,
  readEdgeCache,
  writeEdgeCache,
} from "@/lib/server/edge-cache.server"
import { createMediaPath, serveStoredObject } from "@/lib/server/media.server"
import { findPublicBoardImage } from "@/lib/server/public-board.server"

/** As long as browsers may keep an image after its link is turned off. */
const VIDEO_LINK_TTL_S = 60 * 60
/** An asset id always means the same bytes, so this only limits storage. */
const IMAGE_TTL_S = 24 * 60 * 60
/** Larger files stream straight from R2. */
const MAX_CACHED_IMAGE_BYTES = 10 * 1024 * 1024
const IMAGE_CACHE_CONTROL = "private, max-age=3600"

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

function hasEtag(request: Request, etag: string | null): boolean {
  const known = request.headers.get("if-none-match")
  if (!known || !etag) return false
  if (known.trim() === "*") return true
  const bare = (tag: string) => tag.trim().replace(/^W\//, "")
  return known.split(",").some((tag) => bare(tag) === bare(etag))
}

/** Send an image from the copy nearby, or from R2 and keep a copy. */
async function serveImage(
  request: Request,
  env: Env,
  origin: string,
  image: StoredAsset
): Promise<Response> {
  const fromR2 = () =>
    serveStoredObject(request, env, image, {
      "Cache-Control": IMAGE_CACHE_CONTROL,
    })
  if (request.method !== "GET" || request.headers.has("range")) return fromR2()

  const key = edgeCacheKey(origin, "image", image.objectKey)
  const copy = await readEdgeCache(key)
  if (copy) {
    const headers = new Headers(copy.headers)
    headers.set("Cache-Control", IMAGE_CACHE_CONTROL)
    // The age of our copy says nothing about the visitor's.
    for (const name of ["Age", "CF-Cache-Status", "Expires"]) {
      headers.delete(name)
    }
    if (hasEtag(request, headers.get("etag"))) {
      void copy.body?.cancel()
      headers.delete("Content-Length")
      return new Response(null, { status: 304, headers })
    }
    return new Response(copy.body, { headers })
  }

  const response = await fromR2()
  const size = Number(response.headers.get("content-length"))
  if (response.status === 200 && size > 0 && size <= MAX_CACHED_IMAGE_BYTES) {
    await writeEdgeCache(key, response.clone(), IMAGE_TTL_S)
  }
  return response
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

  const image = await findPublicBoardImage(
    url.origin,
    parsed.token,
    parsed.imageId
  )
  // A player asks for a video in many small ranges. Sending it to a temporary
  // link means only the first of them reaches the database.
  if (image?.mime.startsWith("video/")) {
    const path = await createMediaPath(image, VIDEO_LINK_TTL_S)
    return new Response(null, {
      status: 302,
      headers: { Location: path, "Cache-Control": "no-store" },
    })
  }

  return image
    ? serveImage(request, env, url.origin, image)
    : serveStoredObject(request, env, image, {})
}
