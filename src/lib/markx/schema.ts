import { z } from "zod"

/**
 * Runtime Zod schemas mirroring the TypeScript types in `types.ts`.
 *
 * Used at server-function boundaries to validate workspace state instead
 * of trusting `z.any()` + casts. Keep these in sync with the types.
 */

export const folderColorSchema = z.enum([
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
])

const folderSchema = z.object({
  id: z.string(),
  name: z.string(),
  // A color this version does not know must not lock anyone out of their
  // workspace, so it counts as no color.
  color: folderColorSchema.optional().catch(undefined),
  shortcutTo: z
    .string()
    .regex(/^\/[bs]\/[\w-]{1,64}$/)
    .optional()
    .catch(undefined),
  x: z.number(),
  y: z.number(),
  z: z.number(),
})

const bookmarkSchema = z.object({
  id: z.string(),
  folderId: z.string(),
  url: z.string(),
  title: z.string(),
  description: z.string().optional(),
  imageUrl: z.string().optional(),
  faviconUrl: z.string().optional(),
  enrichStatus: z.enum(["pending", "done"]).optional(),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
  highlight: z.boolean().optional(),
})

export const noteColorSchema = z.enum([
  "yellow",
  "blue",
  "pink",
  "green",
  "orange",
  "purple",
])

export const noteFontSchema = z.enum(["sans", "serif", "mono", "hand"])
export const noteSizeSchema = z.enum(["s", "m", "l", "xl"])

const noteSchema = z.object({
  id: z.string(),
  folderId: z.string().nullable(),
  content: z.string(),
  color: noteColorSchema,
  font: noteFontSchema,
  fontSize: noteSizeSchema,
  x: z.number(),
  y: z.number(),
  z: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
})

const boardImageSchema = z.object({
  id: z.string(),
  folderId: z.string().nullable(),
  imageId: z.string(),
  thumbId: z.string().optional(),
  clipId: z.string().optional(),
  // It ends up in a player and in links, so nothing but http(s) gets in.
  videoUrl: z.url({ protocol: /^https?$/ }).optional(),
  // Mirrored previews are paths on our own origin.
  posterUrl: z.string().optional(),
  title: z.string().optional(),
  mime: z.string(),
  naturalWidth: z.number(),
  naturalHeight: z.number(),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
})

export const markxStateSchema = z.object({
  folders: z.array(folderSchema),
  bookmarks: z.array(bookmarkSchema),
  notes: z.array(noteSchema),
  images: z.array(boardImageSchema),
  hasOnboarded: z.boolean(),
  zCounter: z.number(),
})
