import { extractBearer, verifyNeonJwt } from "@/lib/auth/jwt"
import { MAX_VIDEO_BYTES } from "@/lib/markx/image-limits"
import { VIDEO_UPLOAD_PATH } from "@/lib/markx/video"
import { streamVideoAssetForUser } from "@/lib/server/assets.server"
import { findOwnerForEditor } from "@/lib/server/shared-board.server"
import {
  MEDIA_PATH,
  MEDIA_UPLOAD_PATH,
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

/** R2 needs the length up front too, so a chunked body cannot be stored. */
function checkUploadSize(request: Request): Response | null {
  const size = Number(request.headers.get("content-length") ?? 0)
  if (!(size > 0)) return fail(411, "Length Required")
  return size > MAX_VIDEO_BYTES ? fail(413, "The file is too large") : null
}

/**
 * `PUT /media/upload/:token` adds an image or a video to a board for an AI app,
 * which has no session here. The link, from `add_image` or
 * `add_video`, carries the permission.
 */
async function handleLinkUpload(request: Request): Promise<Response> {
  if (request.method !== "PUT") return fail(405, "Method Not Allowed")
  const refused = checkUploadSize(request)
  if (refused) return refused
  // Loaded on demand, like the rest of the MCP code.
  const { receiveLinkUpload } =
    await import("@/lib/server/mcp/link-upload.server")
  return receiveLinkUpload(request)
}

/**
 * `PUT /api/video/:assetId` stores a large video. With `?board=<id>` it is for
 * a shared board, whose owner then stores it. It is not a server function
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
  const refused = checkUploadSize(request)
  if (refused) return refused
  if (!request.body) return fail(411, "Length Required")

  const boardId = new URL(request.url).searchParams.get("board")
  const owner = boardId ? await findOwnerForEditor(user.id, boardId) : user.id
  if (!owner) return fail(403, "Not an editor")

  const result = await streamVideoAssetForUser(owner, {
    assetId,
    onlyNew: boardId !== null,
    mime,
    size: Number(request.headers.get("content-length")),
    body: request.body,
  })
  return Response.json(result, { status: result.ok ? 200 : 409 })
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
  if (pathname.startsWith(MEDIA_UPLOAD_PATH)) return handleLinkUpload(request)
  if (!pathname.startsWith(MEDIA_PATH)) return null
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "Method Not Allowed")
  }

  const link = await readMediaPath(pathname)
  if (!link)
    return fail(404, "This link has expired. Open the file from markx again.")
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
