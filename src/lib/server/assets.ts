import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { authMiddleware, requireUser } from "@/lib/auth/middleware"
import { MAX_IMAGE_BYTES } from "@/lib/markx/image-limits"
import {
  fetchImageAssetForUser,
  uploadImageAssetForUser,
} from "@/lib/server/assets.server"

const uploadSchema = z.object({
  imageId: z.string().min(1),
  file: z
    .file()
    .max(MAX_IMAGE_BYTES, "Image exceeds the 20 MB upload limit")
    .refine((file) => file.type.startsWith("image/"), "File must be an image"),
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
    uploadSchema.parse({ imageId: data.get("imageId"), file: data.get("file") })
  )
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    return uploadImageAssetForUser(user.id, data)
  })

const fetchSchema = z.object({ imageId: z.string().min(1) })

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
