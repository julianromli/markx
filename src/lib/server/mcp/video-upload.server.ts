import { mcpEndpoints } from "@/lib/mcp-paths"
import { readUploadPath } from "@/lib/server/media.server"
import type { UploadClaims } from "@/lib/server/media.server"
import {
  addImage,
  describeItem,
  requireFolder,
  requireItem,
} from "@/lib/server/mcp/board-ops"
import { loadBoard, mutateBoard } from "@/lib/server/mcp/board-store.server"
import { ToolError } from "@/lib/server/mcp/tool-error"
import { LINK_USED, storeVideo } from "@/lib/server/mcp/video-source.server"
import type { StoredVideo } from "@/lib/server/mcp/video-source.server"

/** Put a stored video on the board the claims name, and describe it. */
export async function addStoredVideo(
  claims: Omit<UploadClaims, "exp">,
  video: StoredVideo,
  origin: string
): Promise<Record<string, unknown>> {
  const { userId, boardId, assetId, folderId, title, x, y } = claims
  return mutateBoard({ userId, boardId }, (state) => {
    if (state.images.some((image) => image.imageId === assetId)) {
      throw new ToolError(LINK_USED)
    }
    const added = addImage(state, {
      folderId,
      imageId: assetId,
      mime: video.mime,
      naturalWidth: video.width,
      naturalHeight: video.height,
      title,
      x,
      y,
    })
    return {
      state: added.state,
      result: describeItem(
        added.state,
        requireItem(added.state, added.image.id),
        { origin }
      ),
    }
  })
}

function answer(status: number, body: object): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

/** Body of `PUT /media/upload/:token`; `media-route.ts` checked its size. */
export async function receiveVideoUpload(request: Request): Promise<Response> {
  const claims = await readUploadPath(new URL(request.url).pathname)
  if (!claims) {
    return answer(404, {
      error: "This upload link has expired. Call create_video_upload again.",
    })
  }
  const { userId, boardId, assetId, folderId } = claims
  try {
    // Before reading the file, as access may have ended since.
    const board = await loadBoard({ userId, boardId })
    if (folderId != null) requireFolder(board.state, folderId)
    if (!request.body) throw new ToolError("The request has no file.")
    const video = await storeVideo(board.ownerUserId, assetId, {
      body: request.body,
      size: Number(request.headers.get("content-length")),
    })
    const { appOrigin } = mcpEndpoints(request.url)
    return answer(201, { item: await addStoredVideo(claims, video, appOrigin) })
  } catch (error) {
    if (error instanceof ToolError) return answer(400, { error: error.message })
    console.error("[markx mcp] video upload failed", error)
    return answer(500, {
      error: "The upload failed. Call create_video_upload for a new link.",
    })
  }
}
