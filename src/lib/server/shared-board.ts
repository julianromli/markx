import {
  addBoardShortcutForUser,
  leaveBoardForUser,
} from "@/lib/server/board-shortcut.server"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { z } from "zod"

import { authMiddleware, requireUser } from "@/lib/auth/middleware"
import { markxStateSchema } from "@/lib/markx/schema"
import { SHARE_COVER_STYLES } from "@/lib/markx/share-cover"
import type {
  AddShortcutResult,
  SharedBoardAccessView,
  SharedBoardMeta,
  SharedBoardSaveResult,
  SharedBoardSnapshot,
  SharedWithMeBoard,
  UpdateShareSlugResult,
} from "@/lib/markx/shared-board"
import {
  acceptEditorLinkForUser,
  createSharedBoardForUser,
  deleteSharedBoardForUser,
  fetchSharedBoardImageForUser,
  getSharedBoardAccessForUser,
  listMySharedBoardsForUser,
  listSharedWithMeForUser,
  loadSharedBoardByIdForCaller,
  loadSharedBoardSnapshotForCaller,
  regenerateLinkForUser,
  removeMemberForUser,
  saveSharedBoardForUser,
  updateCoverStyleForUser,
  updateLinkSlugForUser,
  updateLinkTogglesForUser,
} from "@/lib/server/shared-board.server"
import {
  deleteShareCovers,
  getShareCoverInfo,
  getShareMeta,
} from "@/lib/server/share-cover.server"
import {
  loadSharedBoardSnapshotForGuest,
  recordSharedBoardView,
} from "@/lib/server/public-board.server"
import type { CreateSharedBoardResult } from "@/lib/server/shared-board.server"

export type { CreateSharedBoardResult }

const createSchema = z.object({
  folderId: z.string(),
  title: z.string(),
})

/** Share a folder (owner only). No lift — the folder stays in the owner's workspace. */
export const createSharedBoard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createSchema)
  .handler(async ({ data, context }): Promise<CreateSharedBoardResult> => {
    const user = requireUser(context)
    return createSharedBoardForUser(user.id, user.email, data)
  })

const tokenSchema = z.object({ token: z.string() })
const viewSchema = z.object({
  token: z.string(),
  viewerSeed: z.string().min(1).max(128),
})

/**
 * Load a shared board by token. Public: no login required for a view
 * token. An edit token returns `requiresLogin: true` when the caller is
 * not yet a member so the client can prompt login then accept.
 */
export const loadSharedBoardByToken = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(tokenSchema)
  .handler(async ({ data, context }): Promise<SharedBoardSnapshot | null> => {
    // Signed-in visitors may have a role, and edit from what they get.
    return context.user
      ? loadSharedBoardSnapshotForCaller(data.token, context.user.id)
      : loadSharedBoardSnapshotForGuest(data.token)
  })

/** Record one anonymous view. The client limits this to one call per session. */
export const recordSharedBoardViewEvent = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(viewSchema)
  .handler(async ({ data }): Promise<boolean> => {
    return recordSharedBoardView(data.token, data.viewerSeed)
  })

const boardIdOnlySchema = z.object({ boardId: z.string() })

/** Load a shared board by board id (owner/editor, authenticated). */
export const loadSharedBoardById = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(boardIdOnlySchema)
  .handler(async ({ data, context }): Promise<SharedBoardSnapshot | null> => {
    const user = requireUser(context)
    return loadSharedBoardByIdForCaller(user.id, data.boardId)
  })

const boardImageSchema = z.object({
  boardId: z.string(),
  imageId: z.string().min(1),
})

/** Image bytes for the owner or an editor (404 when they may not see it). */
export const fetchSharedBoardImage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(boardImageSchema)
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    return fetchSharedBoardImageForUser(user.id, data.boardId, data.imageId)
  })

const saveSchema = z.object({
  boardId: z.string(),
  state: markxStateSchema,
  /** The board the edits were made on. Tabs from an older version omit it. */
  baseState: markxStateSchema.optional(),
  baseVersion: z.number().int().positive(),
  deletedImageIds: z.array(z.string()).optional(),
})

/** Save a shared board, merged with what others changed (owner/editor). */
export const saveSharedBoard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(saveSchema)
  .handler(async ({ data, context }): Promise<SharedBoardSaveResult> => {
    const user = requireUser(context)
    return saveSharedBoardForUser(user.id, data)
  })

/** Accept an edit link and become an editor member (logged-in caller). */
export const acceptEditorLink = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(tokenSchema)
  .handler(async ({ data, context }): Promise<{ boardId: string } | null> => {
    const user = requireUser(context)
    return acceptEditorLinkForUser(user.id, user.email, data.token)
  })

const shortcutSchema = z.union([
  z.object({ token: z.string() }),
  z.object({ boardId: z.string() }),
])

/** Put a shortcut to someone else's board on the caller's Home. */
export const addBoardShortcut = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(shortcutSchema)
  .handler(async ({ data, context }): Promise<AddShortcutResult> => {
    const user = requireUser(context)
    return addBoardShortcutForUser(user, data)
  })

const boardIdSchema = z.object({ boardId: z.string() })

/** Leave a board that someone else shared with the caller. */
export const leaveSharedBoard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(boardIdSchema)
  .handler(async ({ data, context }): Promise<void> => {
    await leaveBoardForUser(requireUser(context).id, data.boardId)
  })

/** Manage-access view for the owner: the single link + members. */
export const getSharedBoardAccess = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(boardIdSchema)
  .handler(async ({ data, context }): Promise<SharedBoardAccessView | null> => {
    const user = requireUser(context)
    const view = await getSharedBoardAccessForUser(user.id, data.boardId)
    return view && { ...view, cover: await getShareCoverInfo(data.boardId) }
  })

/** Title, description, and image a share link shows on other sites. Public. */
export const getSharedBoardMeta = createServerFn({ method: "GET" })
  .validator(tokenSchema)
  .handler(async ({ data }): Promise<SharedBoardMeta | null> => {
    return getShareMeta(data.token, new URL(getRequest().url).origin)
  })

const coverStyleSchema = z.object({
  boardId: z.string(),
  style: z.enum(SHARE_COVER_STYLES),
})

/** Pick the link preview's style (owner). */
export const updateSharedBoardCoverStyle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(coverStyleSchema)
  .handler(async ({ data, context }): Promise<boolean> => {
    const user = requireUser(context)
    return updateCoverStyleForUser(user.id, data.boardId, data.style)
  })

/** Regenerate the single share link's token (owner). */
export const regenerateSharedBoardLink = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(boardIdSchema)
  .handler(async ({ data, context }): Promise<{ token: string } | null> => {
    const user = requireUser(context)
    return regenerateLinkForUser(user.id, data.boardId)
  })

const slugSchema = z.object({
  boardId: z.string(),
  slug: z.string().max(200),
})

/** Set a custom share link (owner). The previous link stops working. */
export const updateSharedBoardLinkSlug = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(slugSchema)
  .handler(async ({ data, context }): Promise<UpdateShareSlugResult> => {
    const user = requireUser(context)
    return updateLinkSlugForUser(user.id, data.boardId, data.slug)
  })

const togglesSchema = z.object({
  boardId: z.string(),
  allowRead: z.boolean(),
  allowEdit: z.boolean(),
})

/** Update the single share link's read/edit toggles (owner). */
export const updateSharedBoardLinkToggles = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(togglesSchema)
  .handler(async ({ data, context }): Promise<boolean> => {
    const user = requireUser(context)
    return updateLinkTogglesForUser(
      user.id,
      data.boardId,
      data.allowRead,
      data.allowEdit
    )
  })

const removeMemberSchema = z.object({
  boardId: z.string(),
  memberUserId: z.string(),
})

/** Remove an editor member (owner). */
export const removeSharedBoardMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(removeMemberSchema)
  .handler(async ({ data, context }): Promise<boolean> => {
    const user = requireUser(context)
    return removeMemberForUser(user.id, data.boardId, data.memberUserId)
  })

const deleteSchema = z.object({
  boardId: z.string(),
})

/**
 * Unshare a board (owner only). The folder and its items stay in the
 * owner's workspace; only the sharing metadata is removed.
 */
export const deleteSharedBoard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(deleteSchema)
  .handler(async ({ data, context }) => {
    const user = requireUser(context)
    const result = await deleteSharedBoardForUser(user.id, data.boardId)
    if (result.ok) await deleteShareCovers(data.boardId)
    return result
  })

/** Boards shared with the caller (for the "shared with me" list). */
export const listSharedWithMe = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<SharedWithMeBoard[]> => {
    const user = requireUser(context)
    return listSharedWithMeForUser(user.id)
  })

/** What Home shows about sharing: the caller's shared folders, and the names of
 * the boards that shortcuts open. */
export const listBoardsForHome = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const user = requireUser(context)
    const [mine, withMe] = await Promise.all([
      listMySharedBoardsForUser(user.id),
      listSharedWithMeForUser(user.id),
    ])
    return {
      mine: mine.map(({ folderId, boardId }) => ({ folderId, boardId })),
      titles: withMe.map(({ boardId, title }) => ({ boardId, title })),
    }
  })
