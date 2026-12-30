import { MAX_IMAGE_BYTES } from "@/lib/markx/image-limits"
import { mcpEndpoints } from "@/lib/mcp-paths"
import { uploadImageAssetForUser } from "@/lib/server/assets.server"
import { readUploadPath } from "@/lib/server/media.server"
import type { UploadClaims } from "@/lib/server/media.server"
import {
  addImage,
  describeItem,
  requireFolder,
  requireItem,
} from "@/lib/server/mcp/board-ops"
import { loadBoard, mutateBoard } from "@/lib/server/mcp/board-store.server"
import { loadImageFromRequest } from "@/lib/server/mcp/image-source.server"
import { STORAGE_FULL, ToolError } from "@/lib/server/mcp/tool-error"
import { LINK_USED, storeVideo } from "@/lib/server/mcp/video-source.server"
import { loggableError } from "@/lib/server/log-error"

type StoredMedia = { mime: string; width: number; height: number }

/** Put a stored file on the board the claims name, and describe the item. */
export async function addStoredMedia(
  claims: Omit<UploadClaims, "exp" | "kind">,
  media: StoredMedia,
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
      mime: media.mime,
      naturalWidth: media.width,
      naturalHeight: media.height,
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

async function storeImage(
  ownerUserId: string,
  imageId: string,
  request: Request
): Promise<StoredMedia> {
  const { bytes, mime, width, height } = await loadImageFromRequest(request)
  const stored = await uploadImageAssetForUser(ownerUserId, {
    imageId,
    file: new Blob([bytes], { type: mime }),
    onlyNew: true,
  })
  if (!stored.ok) {
    throw new ToolError(
      stored.reason === "storage_full" ? STORAGE_FULL : LINK_USED
    )
  }
  return { mime, width, height }
}

function answer(status: number, body: object): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

/** Body of `PUT /media/upload/:token`; `media-route.ts` checked the method. */
export async function receiveLinkUpload(request: Request): Promise<Response> {
  const claims = await readUploadPath(new URL(request.url).pathname)
  if (!claims) {
    return answer(404, {
      error: "This upload link has expired. Create a new one.",
    })
  }
  const { kind, userId, boardId, assetId, folderId } = claims
  const size = Number(request.headers.get("content-length"))
  if (kind === "image" && size > MAX_IMAGE_BYTES) {
    return answer(413, {
      error: `The image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
    })
  }
  try {
    // Before reading the file, as access may have ended since.
    const board = await loadBoard({ userId, boardId })
    if (folderId != null) requireFolder(board.state, folderId)
    if (!request.body) throw new ToolError("The request has no file.")
    const media =
      kind === "image"
        ? await storeImage(board.ownerUserId, assetId, request)
        : await storeVideo(board.ownerUserId, assetId, {
            body: request.body,
            size,
          })
    const { appOrigin } = mcpEndpoints(request.url)
    return answer(201, { item: await addStoredMedia(claims, media, appOrigin) })
  } catch (error) {
    if (error instanceof ToolError) return answer(400, { error: error.message })
    console.error("[markx mcp] upload failed", loggableError(error))
    return answer(500, {
      error: "The upload failed. Try again with a new link.",
    })
  }
}
