import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { authMiddleware, requireUser } from "@/lib/auth/middleware"
import { assetFileName } from "@/lib/markx/asset-file-name"
import { MAX_IMAGE_BYTES, MAX_MEDIA_LINKS } from "@/lib/markx/image-limits"
import {
  fetchImageAssetForUser,
  findAssetForUser,
  findAssetsForUser,
  uploadImageAssetForUser,
} from "@/lib/server/assets.server"
import { VIEW_LINK_TTL_S, createMediaPath } from "@/lib/server/media.server"
import {
  findOwnerForEditor,
  findSharedBoardImageForUser,
} from "@/lib/server/shared-board.server"

const uploadSchema = z.object({
  imageId: z.string().min(1),
  /** The shared board it is for; its owner then stores the file. */
  boardId: z.string().min(1).nullable(),
  file: z
    .file()
    .max(MAX_IMAGE_BYTES, "Image exceeds the 20 MB upload limit")
    .refine(
      (file) => /^(image|video)\//.test(file.type),
      "File must be an image or a video"
    ),
})

/**
 * Upload an image to private R2 on behalf of the authenticated caller.
 *
 * Takes `FormData` with `imageId` and `file`, so the bytes travel as-is
 * instead of as a base64 string inside JSON. Owner isolation is enforced
 * both by the JWT-derived `userId` and the `users/{userId}/images/...`
 * key prefix.
 */
export const uploadImageAsset = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: FormData) =>
    uploadSchema.parse({
      imageId: data.get("imageId"),
      boardId: data.get("boardId"),
      file: data.get("file"),
    })
  )
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    const { imageId, boardId, file } = data
    if (!boardId) return uploadImageAssetForUser(user.id, { imageId, file })
    const owner = await findOwnerForEditor(user.id, boardId)
    if (!owner) return { ok: false as const, reason: "not_editor" as const }
    return uploadImageAssetForUser(owner, { imageId, file, onlyNew: true })
  })

const mediaLinkSchema = z.object({
  assetId: z.string().min(1),
  /** The shared board it is on, when it belongs to that board's owner. */
  boardId: z.string().min(1).optional(),
  /** Id of the item, to save its file instead of playing it. */
  downloadFor: z.string().min(1).max(200).optional(),
})

const fetchSchema = z.object({ imageId: z.string().min(1) })

/**
 * A temporary address for one of the caller's files, for a `<video>` that has
 * to stream and seek. Null when the file is missing or not the caller's.
 */
export const getMediaLink = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(mediaLinkSchema)
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    const asset = data.boardId
      ? await findSharedBoardImageForUser(user.id, data.boardId, data.assetId)
      : await findAssetForUser(user.id, data.assetId)
    if (!asset) return null
    return createMediaPath(
      asset,
      VIEW_LINK_TTL_S,
      data.downloadFor ? assetFileName(data.downloadFor, asset.mime) : undefined
    )
  })

/**
 * {@link getMediaLink} for many of the caller's own files in one query. A
 * board asks for all videos in view, so that each plays at once when hovered.
 */
export const getMediaLinks = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      assetIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_MEDIA_LINKS),
    })
  )
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    const found = await findAssetsForUser(user.id, data.assetIds)
    return Promise.all(
      data.assetIds.map(async (assetId) => {
        const asset = found.get(assetId)
        return asset ? createMediaPath(asset, VIEW_LINK_TTL_S) : null
      })
    )
  })

/**
 * Fetch an image from private R2 on behalf of the authenticated caller.
 *
 * Returns the raw `Response` (404 when the asset is missing or not the
 * caller's). The Worker verifies the JWT and ownership before it reads from
 * R2 — the browser never touches the bucket binding directly.
 */
export const fetchImageAsset = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(fetchSchema)
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    return fetchImageAssetForUser(user.id, data.imageId)
  })
