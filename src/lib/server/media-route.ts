import { extractBearer, verifyNeonJwt } from "@/lib/auth/jwt"
import { MAX_VIDEO_BYTES } from "@/lib/markx/image-limits"
import { VIDEO_UPLOAD_PATH } from "@/lib/markx/video"
import { streamVideoAssetForUser } from "@/lib/server/assets.server"
import {
  MEDIA_PATH,
  readMediaPath,
  serveStoredObject,
} from "@/lib/server/media.server"

const ASSET_ID = /^[\w-]{10,64}$/

function fail(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

/**
 * `PUT /api/video/:assetId` stores a large video. It is not a server function
 * because those read the whole body into memory first, and a Worker has 128 MB.
 */
async function handleUpload(
  request: Request,
  env: Env,
  assetId: string
): Promise<Response> {
  if (request.method !== "PUT") return fail(405, "Method Not Allowed")
  const user = await verifyNeonJwt(
    extractBearer(request.headers.get("authorization")),
    env
  )
  if (!user) return fail(401, "Unauthorized")

  const mime = request.headers.get("content-type") ?? ""
  if (!ASSET_ID.test(assetId) || !/^video\/[\w.+-]+$/.test(mime)) {
    return fail(400, "Not a video")
  }
  // R2 needs the length up front too, so a chunked body cannot be stored.
  const size = Number(request.headers.get("content-length") ?? 0)
  if (!request.body || !(size > 0)) return fail(411, "Length Required")
  if (size > MAX_VIDEO_BYTES) return fail(413, "Video is too large")

  const { ok } = await streamVideoAssetForUser(user.id, {
    assetId,
    mime,
    body: request.body,
  })
  return Response.json({ ok }, { status: ok ? 200 : 409 })
}

/** Video uploads and temporary media links; null for any other path. */
export async function handleMediaRequest(
  request: Request,
  env: Env
): Promise<Response | null> {
  const { pathname } = new URL(request.url)
  if (pathname.startsWith(VIDEO_UPLOAD_PATH)) {
    return handleUpload(request, env, pathname.slice(VIDEO_UPLOAD_PATH.length))
  }
  if (!pathname.startsWith(MEDIA_PATH)) return null
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "Method Not Allowed")
  }

  const link = await readMediaPath(pathname)
  if (!link) return fail(404, "This link has expired")
  return serveStoredObject(request, env, link, {
    "Cache-Control": "private, max-age=3600",
    "Referrer-Policy": "no-referrer",
    ...(link.name
      ? {
          "Content-Disposition": `attachment; filename="${link.name.replace(/[^\w. -]/g, "_")}"`,
        }
      : {}),
  })
}
