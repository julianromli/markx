import { and, eq, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm"
import type { SQL } from "drizzle-orm"
import { customAlphabet } from "nanoid"

import { withDb } from "@/lib/db/client"
import type { Database } from "@/lib/db/client"
import {
  assets,
  sharedBoardLinks,
  sharedBoardMembers,
  sharedBoardSlugs,
  sharedBoards,
  workspaces,
} from "@/lib/db/schema"
import {
  mergeWorkspaceStates,
  threeWayMergeWorkspaceStates,
} from "@/lib/markx/merge-workspace"
import type { ShareCoverStyle } from "@/lib/markx/share-cover"
import { isValidShareSlug } from "@/lib/markx/share-slug"
import type { MarkxState } from "@/lib/markx/types"
import type {
  SharedBoardAccess,
  SharedBoardAccessView,
  SharedBoardLinkInfo,
  SharedBoardMemberInfo,
  SharedBoardRole,
  SharedBoardSaveResult,
  SharedBoardSnapshot,
  SharedWithMeBoard,
  UpdateShareSlugResult,
} from "@/lib/markx/shared-board"
import {
  reconcileAssetRows,
  streamPrivateAsset,
} from "@/lib/server/assets.server"
import { readPendingBoardViews } from "@/lib/server/board-views.server"
import type { BoardViews } from "@/lib/server/board-views.server"
import { publishWorkspaceVersion } from "@/lib/server/edge-kv.server"
import { forgetPublicBoards } from "@/lib/server/public-board-cache.server"
import { parseWorkspaceState } from "@/lib/server/workspace-helpers"

/** Avatars the share dialog shows. */
const MAX_VIEWER_SEEDS = 6

const randomShareCode = customAlphabet(
  "23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ",
  8
)

/**
 * Random part of a share link. 8 characters from 55 (no look-alikes such as
 * 0/O or 1/l/I) is about 46 bits: short enough to read out, still far too
 * many to guess. Links created before this used 22 characters and stay valid.
 *
 * A code that could also be a custom name (all lowercase, about 1 in 75) is
 * skipped, so the dialog can tell the two apart.
 */
export function generateShareToken(): string {
  let token = randomShareCode()
  while (isValidShareSlug(token)) token = randomShareCode()
  return token
}

/** True for a Postgres unique violation, including one wrapped by drizzle. */
export function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if ("code" in error && error.code === "23505") return true
  return isUniqueViolation(error.cause)
}

/** Write with a fresh random token, retrying when the token is in use. */
export async function withFreshShareToken(
  write: (token: string) => Promise<unknown>
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const token = generateShareToken()
    try {
      await write(token)
      return token
    } catch (error) {
      if (attempt === 5 || !isUniqueViolation(error)) throw error
    }
  }
}

/**
 * A shared board goes by its folder's current name, so a rename shows up for
 * everyone at once. `sharedBoards.title` is the name at the time of sharing,
 * kept for a board whose folder is gone.
 */
const currentTitle = sql<string>`coalesce((
  select folder->>'name'
  from ${workspaces}, jsonb_array_elements(${workspaces.state}->'folders') folder
  where ${workspaces.userId} = ${sharedBoards.ownerUserId}
    and folder->>'id' = ${sharedBoards.folderId}
  limit 1
), ${sharedBoards.title})`

export function extractSlice(state: MarkxState, folderId: string): MarkxState {
  return {
    folders: state.folders.filter((f) => f.id === folderId),
    bookmarks: state.bookmarks.filter((b) => b.folderId === folderId),
    notes: state.notes.filter((n) => n.folderId === folderId),
    images: state.images.filter((i) => i.folderId === folderId),
    hasOnboarded: true,
    zCounter: state.zCounter,
  }
}

/**
 * The owner's state with only the items of the shared folder, for a query that
 * joins `sharedBoards` and `workspaces`. Other folders then never leave the
 * database. {@link extractSlice} makes the same selection.
 *
 * `jsonb_each` unpacks the stored state once. Reading each list with its own
 * path would unpack all of it every time, which is slower than sending it all.
 */
const boardSliceState = sql<unknown>`(
  select jsonb_object_agg(key, case
    when jsonb_typeof(value) = 'array' then jsonb_path_query_array(
      value,
      case key when 'folders' then '$[*] ? (@.id == $id)'::jsonpath
        else '$[*] ? (@.folderId == $id)'::jsonpath end,
      jsonb_build_object('id', ${sharedBoards.folderId})
    )
    else value
  end)
  from jsonb_each(${workspaces.state})
)`

export function applySliceToOwner(
  ownerState: MarkxState,
  folderId: string,
  slice: MarkxState
): MarkxState {
  return {
    folders: ownerState.folders.map((f) =>
      f.id === folderId
        ? (slice.folders.find((sf) => sf.id === folderId) ?? f)
        : f
    ),
    bookmarks: [
      ...ownerState.bookmarks.filter((b) => b.folderId !== folderId),
      ...slice.bookmarks,
    ],
    notes: [
      ...ownerState.notes.filter((n) => n.folderId !== folderId),
      ...slice.notes,
    ],
    images: [
      ...ownerState.images.filter((i) => i.folderId !== folderId),
      ...slice.images,
    ],
    hasOnboarded: ownerState.hasOnboarded,
    zCounter: Math.max(ownerState.zCounter, slice.zCounter),
  }
}

/**
 * Only the owner deletes from a board, or changes the folder itself. Bring
 * back what an editor's version of it left out or moved elsewhere.
 */
export function restoreForEditor(
  edited: MarkxState,
  cloud: MarkxState,
  folderId: string
): MarkxState {
  const restore = <T extends { id: string; folderId: string | null }>(
    items: T[],
    before: T[]
  ): T[] => {
    const kept = items.filter((item) => item.folderId === folderId)
    const ids = new Set(kept.map((item) => item.id))
    return [...kept, ...before.filter((item) => !ids.has(item.id))]
  }
  return {
    ...edited,
    folders: cloud.folders,
    bookmarks: restore(edited.bookmarks, cloud.bookmarks),
    notes: restore(edited.notes, cloud.notes),
    images: restore(edited.images, cloud.images),
  }
}

/**
 * Add collected public views, all boards or none.
 *
 * The seed list is capped, so board analytics cannot grow with traffic. The
 * seeds need their cast: Postgres cannot infer a type for a bare parameter.
 */
export async function addSharedBoardViews(views: BoardViews[]): Promise<void> {
  await withDb(({ db }) =>
    db.transaction(async (tx) => {
      for (const { boardId, count, seeds } of views) {
        await tx
          .update(sharedBoards)
          .set({
            viewCount: sql`${sharedBoards.viewCount} + ${count}::int`,
            recentViewerSeeds: sql`jsonb_path_query_array(
              ${JSON.stringify(seeds.slice(0, MAX_VIEWER_SEEDS))}::text::jsonb || coalesce(${sharedBoards.recentViewerSeeds}, '[]'::jsonb),
              '$[0 to 5]'
            )`,
          })
          .where(eq(sharedBoards.id, boardId))
      }
    })
  )
}

/**
 * Read a shared board and what the caller may do on it, in one query: opening
 * a board waits for this, and every query is a round trip.
 */
async function loadBoardSlice(
  board: { id: string } | { token: string },
  callerUserId: string | null
): Promise<{
  board: typeof sharedBoards.$inferSelect
  /** Null when the link grants nothing, or there is none. */
  linkAccess: SharedBoardAccess | null
  role: SharedBoardRole | null
  slice: MarkxState
  updatedAt: string
} | null> {
  const rows = await withDb(({ db }) =>
    db
      .select({
        board: sharedBoards,
        allowEdit: sharedBoardLinks.allowEdit,
        ...memberColumns,
        state: boardSliceState,
        updatedAt: workspaces.updatedAt,
      })
      .from(sharedBoards)
      .innerJoin(workspaces, eq(workspaces.userId, sharedBoards.ownerUserId))
      .leftJoin(sharedBoardLinks, eq(sharedBoardLinks.boardId, sharedBoards.id))
      .leftJoin(
        sharedBoardMembers,
        and(
          eq(sharedBoardMembers.boardId, sharedBoards.id),
          // Matches nobody without a caller.
          eq(sharedBoardMembers.userId, sql`${callerUserId}::text`)
        )
      )
      .where(
        "id" in board
          ? eq(sharedBoards.id, board.id)
          : eq(sharedBoardLinks.token, board.token)
      )
      .limit(1)
  )
  const row = rows.at(0)
  if (!row) return null
  const linkAccess = row.allowEdit ? "edit" : "view"
  return {
    board: row.board,
    linkAccess: row.isLinkOn ? linkAccess : null,
    role: row.board.ownerUserId === callerUserId ? "owner" : memberRole(row),
    slice: extractSlice(parseWorkspaceState(row.state), row.board.folderId),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** What a link preview is made from. */
export type ShareCoverSource = {
  boardId: string
  ownerUserId: string
  title: string
  slice: MarkxState
  coverStyle: string
}

/**
 * Read a board for the share dialog's preview settings.
 *
 * In a transaction, because Hyperdrive may answer a plain SELECT from a cache.
 */
export async function loadShareCoverSource(
  boardId: string
): Promise<ShareCoverSource | null> {
  const rows = await withDb(({ db }) =>
    db.transaction((tx) =>
      tx
        .select({ board: sharedBoards, state: workspaces.state })
        .from(sharedBoards)
        .innerJoin(workspaces, eq(workspaces.userId, sharedBoards.ownerUserId))
        .where(eq(sharedBoards.id, boardId))
        .limit(1)
    )
  )
  const row = rows.at(0)
  if (!row) return null
  const { board } = row
  const slice = extractSlice(parseWorkspaceState(row.state), board.folderId)
  return {
    boardId: board.id,
    ownerUserId: board.ownerUserId,
    title: slice.folders.at(0)?.name ?? board.title,
    slice,
    coverStyle: board.coverStyle,
  }
}

export type CreateSharedBoardResult =
  | { ok: true; boardId: string; token: string }
  | { ok: false; reason: "folder_not_found" }
  | { ok: false; reason: "already_shared"; boardId: string }
  | { ok: false; reason: "error"; message: string }

export async function createSharedBoardForUser(
  userId: string,
  ownerEmail: string,
  input: { folderId: string; title: string; allowEdit?: boolean }
): Promise<CreateSharedBoardResult> {
  const boardId = crypto.randomUUID()

  return withDb(async ({ db }) => {
    const wsRows = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.userId, userId))
      .limit(1)
    const workspace = wsRows.at(0)
    if (!workspace) {
      return { ok: false, reason: "error", message: "Workspace not found" }
    }
    const state = parseWorkspaceState(workspace.state)
    const folder = state.folders.find((f) => f.id === input.folderId)
    if (!folder || folder.shortcutTo) {
      return { ok: false, reason: "folder_not_found" }
    }
    const existing = await db
      .select({ id: sharedBoards.id })
      .from(sharedBoards)
      .where(
        and(
          eq(sharedBoards.ownerUserId, userId),
          eq(sharedBoards.folderId, input.folderId)
        )
      )
      .limit(1)
    if (existing.length > 0) {
      return { ok: false, reason: "already_shared", boardId: existing[0].id }
    }

    await db.insert(sharedBoards).values({
      id: boardId,
      ownerUserId: userId,
      ownerEmail,
      folderId: input.folderId,
      title: input.title,
      version: 1,
    })
    const token = await withFreshShareToken((candidate) =>
      db.insert(sharedBoardLinks).values({
        id: crypto.randomUUID(),
        boardId,
        token: candidate,
        allowRead: true,
        allowEdit: input.allowEdit ?? false,
      })
    )
    return { ok: true, boardId, token }
  })
}

const isLinkOn = or(sharedBoardLinks.allowRead, sharedBoardLinks.allowEdit)

/** Columns of a left-joined member and link, for {@link memberRole}. */
const memberColumns = {
  role: sharedBoardMembers.role,
  isLinkOn: sql<boolean>`coalesce(${isLinkOn}, false)`,
}

/** An editor stays one until removed. A viewer also needs the link to be on. */
function memberRole(
  member: { role: string | null; isLinkOn: boolean } | undefined
): SharedBoardRole | null {
  if (member?.role === "editor") return "editor"
  return member?.role && member.isLinkOn ? "viewer" : null
}

/** What `userId` may do on a board without its link. */
export async function roleOnBoard(
  db: Pick<Database, "select">,
  board: { id: string; ownerUserId: string },
  userId: string
): Promise<SharedBoardRole | null> {
  if (board.ownerUserId === userId) return "owner"
  const rows = await db
    .select(memberColumns)
    .from(sharedBoardMembers)
    .leftJoin(
      sharedBoardLinks,
      eq(sharedBoardLinks.boardId, sharedBoardMembers.boardId)
    )
    .where(
      and(
        eq(sharedBoardMembers.boardId, board.id),
        eq(sharedBoardMembers.userId, userId)
      )
    )
    .limit(1)
  return memberRole(rows.at(0))
}

/** Who owns the board, if `userId` may add files to it. */
export async function findOwnerForEditor(
  userId: string,
  boardId: string
): Promise<string | null> {
  return withDb(async ({ db }) => {
    const rows = await db
      .select({ id: sharedBoards.id, ownerUserId: sharedBoards.ownerUserId })
      .from(sharedBoards)
      .where(eq(sharedBoards.id, boardId))
      .limit(1)
    const board = rows.at(0)
    const role = board && (await roleOnBoard(db, board, userId))
    return role === "owner" || role === "editor" ? board!.ownerUserId : null
  })
}

/** Remember someone who put the board on their Home. Editors stay editors. */
export async function addViewerForUser(
  user: { id: string; email: string },
  boardId: string
): Promise<void> {
  await withDb(({ db }) =>
    db
      .insert(sharedBoardMembers)
      .values({ boardId, userId: user.id, email: user.email, role: "viewer" })
      .onConflictDoNothing()
  )
}

export async function removeMembership(
  userId: string,
  boardId: string
): Promise<void> {
  await withDb(({ db }) =>
    db
      .delete(sharedBoardMembers)
      .where(
        and(
          eq(sharedBoardMembers.boardId, boardId),
          eq(sharedBoardMembers.userId, userId)
        )
      )
  )
}

export async function loadSharedBoardSnapshotForCaller(
  token: string,
  callerUserId: string | null
): Promise<SharedBoardSnapshot | null> {
  const loaded = await loadBoardSlice({ token }, callerUserId)
  if (!loaded?.linkAccess) return null
  const { board, slice, role, linkAccess: access } = loaded
  // The owner can delete the folder without ending the share.
  if (slice.folders.length === 0) return null

  return {
    boardId: board.id,
    title: slice.folders.at(0)?.name ?? board.title,
    state: slice,
    version: board.version,
    updatedAt: loaded.updatedAt,
    access,
    requiresLogin:
      access === "edit" && !(role === "owner" || role === "editor"),
    role,
    callerUserId: callerUserId ?? undefined,
  }
}

export async function loadSharedBoardByIdForCaller(
  callerUserId: string,
  boardId: string
): Promise<SharedBoardSnapshot | null> {
  const loaded = await loadBoardSlice({ id: boardId }, callerUserId)
  if (!loaded?.role) return null
  const { board, slice, role } = loaded
  // The owner can delete the folder without ending the share.
  if (slice.folders.length === 0) return null

  return {
    boardId: board.id,
    title: slice.folders.at(0)?.name ?? board.title,
    state: slice,
    version: board.version,
    updatedAt: loaded.updatedAt,
    access: role === "viewer" ? "view" : "edit",
    requiresLogin: false,
    role,
    callerUserId,
  }
}

/**
 * Find an image of a shared board the caller has `access` to.
 *
 * The asset belongs to the board owner, so access to the board alone is not
 * enough: the image must also sit in the shared folder right now, or a caller
 * could read other images from the owner's workspace. One query checks it all.
 */
async function findSharedBoardImage(
  imageId: string,
  access: (db: Database) => SQL | undefined
): Promise<{ objectKey: string; mime: string } | undefined> {
  const boardHasImage = (key: "imageId" | "thumbId" | "clipId") =>
    sql`${workspaces.state} @> jsonb_build_object('images', jsonb_build_array(
      jsonb_build_object(
        'folderId', ${sharedBoards.folderId},
        ${key}::text, ${imageId}::text
      )
    ))`

  const rows = await withDb(({ db }) =>
    db
      .select({ objectKey: assets.objectKey, mime: assets.mime })
      .from(sharedBoards)
      .innerJoin(workspaces, eq(workspaces.userId, sharedBoards.ownerUserId))
      .innerJoin(
        assets,
        and(
          eq(assets.userId, sharedBoards.ownerUserId),
          eq(assets.id, imageId),
          isNull(assets.deletedAt)
        )
      )
      .where(
        and(
          access(db),
          or(
            boardHasImage("imageId"),
            boardHasImage("thumbId"),
            boardHasImage("clipId")
          )
        )
      )
      .limit(1)
  )
  return rows.at(0)
}

/** Image of a board opened through its link, while the link grants anything. */
export function findSharedBoardImageByToken(token: string, imageId: string) {
  return findSharedBoardImage(imageId, (db) =>
    inArray(
      sharedBoards.id,
      db
        .select({ boardId: sharedBoardLinks.boardId })
        .from(sharedBoardLinks)
        .where(and(eq(sharedBoardLinks.token, token), isLinkOn))
    )
  )
}

/** Serve an image of a board opened through its link. */
export async function fetchSharedBoardImageByToken(
  token: string,
  imageId: string
): Promise<Response> {
  return streamPrivateAsset(await findSharedBoardImageByToken(token, imageId))
}

/** Image of a shared board, for its owner or a member (`roleOnBoard`). */
export function findSharedBoardImageForUser(
  callerUserId: string,
  boardId: string,
  imageId: string
) {
  return findSharedBoardImage(imageId, (db) =>
    and(
      eq(sharedBoards.id, boardId),
      or(
        eq(sharedBoards.ownerUserId, callerUserId),
        inArray(
          sharedBoards.id,
          db
            .select({ boardId: sharedBoardMembers.boardId })
            .from(sharedBoardMembers)
            .leftJoin(
              sharedBoardLinks,
              eq(sharedBoardLinks.boardId, sharedBoardMembers.boardId)
            )
            .where(
              and(
                eq(sharedBoardMembers.userId, callerUserId),
                or(eq(sharedBoardMembers.role, "editor"), isLinkOn)
              )
            )
        )
      )
    )
  )
}

/** Serve an image of a shared board to its owner or a member. */
export async function fetchSharedBoardImageForUser(
  callerUserId: string,
  boardId: string,
  imageId: string
): Promise<Response> {
  return streamPrivateAsset(
    await findSharedBoardImageForUser(callerUserId, boardId, imageId)
  )
}

/**
 * Always merge, even when the version matches: the owner also edits this
 * folder from their own workspace, and that does not change the version.
 */
export function mergeBoardSave(
  input: { state: MarkxState; baseState?: MarkxState; baseVersion: number },
  cloud: MarkxState,
  cloudVersion: number
): MarkxState {
  if (input.baseState) {
    return threeWayMergeWorkspaceStates(input.baseState, input.state, cloud)
  }
  // Tabs opened before `baseState` existed.
  return cloudVersion === input.baseVersion
    ? input.state
    : mergeWorkspaceStates(input.state, cloud)
}

export async function saveSharedBoardForUser(
  userId: string,
  input: {
    boardId: string
    state: MarkxState
    baseState?: MarkxState
    baseVersion: number
    deletedImageIds?: string[]
  }
): Promise<SharedBoardSaveResult> {
  return withDb(async ({ db }) => {
    const boardRows = await db
      .select()
      .from(sharedBoards)
      .where(eq(sharedBoards.id, input.boardId))
      .limit(1)
    const board = boardRows.at(0)
    if (!board) {
      return { ok: false, reason: "error", message: "Board not found" }
    }

    const role = await roleOnBoard(db, board, userId)
    if (role !== "owner" && role !== "editor") {
      return { ok: false, reason: "error", message: "Not an editor" }
    }
    const isOwner = role === "owner"

    const outcome = await db.transaction(async (tx) => {
      const lockedBoardRows = await tx
        .select()
        .from(sharedBoards)
        .where(eq(sharedBoards.id, input.boardId))
        .limit(1)
        .for("update")
      const lockedBoard = lockedBoardRows.at(0)
      if (!lockedBoard) return { kind: "not_found" as const }

      const wsRows = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, lockedBoard.ownerUserId))
        .limit(1)
        .for("update")
      const workspace = wsRows.at(0)
      if (!workspace) return { kind: "not_found" as const }

      const ownerState = parseWorkspaceState(workspace.state)
      const folderId = lockedBoard.folderId
      const cloudSlice = extractSlice(ownerState, folderId)
      // Deleted by its owner. Items added now would be out of anyone's sight.
      if (cloudSlice.folders.length === 0) return { kind: "not_found" as const }
      const merged = mergeBoardSave(input, cloudSlice, lockedBoard.version)
      const sliceToWrite = isOwner
        ? merged
        : restoreForEditor(merged, cloudSlice, folderId)

      const newState = applySliceToOwner(ownerState, folderId, sliceToWrite)

      const wsUpdated = await tx
        .update(workspaces)
        .set({
          state: newState,
          version: workspace.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workspaces.userId, lockedBoard.ownerUserId),
            eq(workspaces.version, workspace.version)
          )
        )
        .returning({ version: workspaces.version })

      if (wsUpdated.length === 0) return { kind: "race" as const }

      const boardUpdated = await tx
        .update(sharedBoards)
        .set({
          version: lockedBoard.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(sharedBoards.id, input.boardId),
            eq(sharedBoards.version, lockedBoard.version)
          )
        )
        .returning({
          version: sharedBoards.version,
          updatedAt: sharedBoards.updatedAt,
        })

      if (boardUpdated.length === 0) return { kind: "race" as const }

      await reconcileAssetRows(
        tx,
        lockedBoard.ownerUserId,
        newState,
        isOwner ? input.deletedImageIds : undefined
      )

      return {
        kind: "saved" as const,
        version: boardUpdated[0].version,
        updatedAt: boardUpdated[0].updatedAt,
        state: sliceToWrite,
        workspaceVersion: wsUpdated[0].version,
      }
    })

    if (outcome.kind === "not_found") {
      return { ok: false, reason: "error", message: "Board not found" }
    }
    if (outcome.kind === "race") {
      const slice = await loadBoardSlice({ id: input.boardId }, userId)
      return slice
        ? {
            ok: false,
            reason: "conflict",
            cloudVersion: slice.board.version,
            cloudState: slice.slice,
            cloudUpdatedAt: slice.updatedAt,
          }
        : { ok: false, reason: "error", message: "Board not found" }
    }

    await publishWorkspaceVersion(board.ownerUserId, outcome.workspaceVersion)
    return {
      ok: true,
      version: outcome.version,
      updatedAt: outcome.updatedAt.toISOString(),
      state: outcome.state,
    }
  })
}

export async function acceptEditorLinkForUser(
  userId: string,
  email: string,
  token: string
): Promise<{ boardId: string } | null> {
  return withDb(async ({ db }) => {
    const linkRows = await db
      .select()
      .from(sharedBoardLinks)
      .where(eq(sharedBoardLinks.token, token))
      .limit(1)
    const link = linkRows.at(0)
    if (!link || !link.allowEdit) return null
    await db
      .insert(sharedBoardMembers)
      .values({ boardId: link.boardId, userId, email, role: "editor" })
      .onConflictDoUpdate({
        target: [sharedBoardMembers.boardId, sharedBoardMembers.userId],
        set: { role: "editor", email },
      })
    return { boardId: link.boardId }
  })
}

/**
 * Unshare a board (owner only). Live-reference: the folder and its items
 * STAY in the owner's workspace; only the sharing metadata is removed.
 */
export async function deleteSharedBoardForUser(
  userId: string,
  boardId: string
): Promise<{ ok: true } | { ok: false; reason: "error"; message: string }> {
  return withDb(async ({ db }) => {
    const boardRows = await db
      .select({ ownerUserId: sharedBoards.ownerUserId })
      .from(sharedBoards)
      .where(eq(sharedBoards.id, boardId))
      .limit(1)
    if (boardRows.at(0)?.ownerUserId !== userId) {
      return {
        ok: false,
        reason: "error",
        message: "Board not found or not owner",
      }
    }
    await changeLink(db, boardId, async (tx) => {
      await tx
        .delete(sharedBoardLinks)
        .where(eq(sharedBoardLinks.boardId, boardId))
      await tx
        .delete(sharedBoardMembers)
        .where(eq(sharedBoardMembers.boardId, boardId))
      await tx.delete(sharedBoards).where(eq(sharedBoards.id, boardId))
    })
    return { ok: true }
  })
}

/* ------------------------------------------------------------------ */
/* Manage access (owner only)                                          */

async function requireBoardOwner(
  db: Parameters<Parameters<typeof withDb>[0]>[0]["db"],
  userId: string,
  boardId: string
): Promise<boolean> {
  const rows = await db
    .select({ ownerUserId: sharedBoards.ownerUserId })
    .from(sharedBoards)
    .where(eq(sharedBoards.id, boardId))
    .limit(1)
  return rows.at(0)?.ownerUserId === userId
}

async function linkTokens(
  db: Pick<Database, "select">,
  boardId: string
): Promise<string[]> {
  const rows = await db
    .select({ token: sharedBoardLinks.token })
    .from(sharedBoardLinks)
    .where(eq(sharedBoardLinks.boardId, boardId))
  return rows.map((row) => row.token)
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

/**
 * Change what a board's link shows or grants, and drop the public copies under
 * its old and new address. The caller checks that the user owns the board.
 *
 * The copies go first and the commit comes last, so the change is undone when
 * they cannot be dropped. Nobody is told that a link is off while a copy still
 * answers.
 */
function changeLink<T>(
  db: Database,
  boardId: string,
  change: (tx: Transaction) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    const before = await linkTokens(tx, boardId)
    const result = await change(tx)
    const after = await linkTokens(tx, boardId)
    await forgetPublicBoards([...new Set([...before, ...after])])
    return result
  })
}

export async function getSharedBoardAccessForUser(
  userId: string,
  boardId: string
): Promise<Omit<SharedBoardAccessView, "cover"> | null> {
  return withDb(async ({ db }) => {
    if (!(await requireBoardOwner(db, userId, boardId))) return null
    const boardRows = await db
      .select({ ...getTableColumns(sharedBoards), title: currentTitle })
      .from(sharedBoards)
      .where(eq(sharedBoards.id, boardId))
      .limit(1)
    const board = boardRows.at(0)
    if (!board) return null

    const linkRows = await db
      .select()
      .from(sharedBoardLinks)
      .where(eq(sharedBoardLinks.boardId, boardId))
      .limit(1)
    const link = linkRows.at(0)
    const linkInfo: SharedBoardLinkInfo | null = link
      ? {
          id: link.id,
          token: link.token,
          allowRead: link.allowRead,
          allowEdit: link.allowEdit,
          createdAt: link.createdAt.toISOString(),
        }
      : null

    const memberRows = await db
      .select()
      .from(sharedBoardMembers)
      .where(eq(sharedBoardMembers.boardId, boardId))
    const members: SharedBoardMemberInfo[] = memberRows.map((m) => ({
      userId: m.userId,
      email: m.email,
      role: m.role as SharedBoardRole,
      createdAt: m.createdAt.toISOString(),
    }))

    const recent = await readPendingBoardViews(boardId)
    return {
      boardId,
      title: board.title,
      link: linkInfo,
      members,
      viewCount: board.viewCount + recent.count,
      recentViewerSeeds: [...recent.seeds, ...board.recentViewerSeeds].slice(
        0,
        MAX_VIEWER_SEEDS
      ),
    }
  })
}

export async function listSharedWithMeForUser(
  userId: string
): Promise<SharedWithMeBoard[]> {
  return withDb(async ({ db }) => {
    const rows = await db
      .select({
        boardId: sharedBoardMembers.boardId,
        title: currentTitle,
        ownerEmail: sharedBoards.ownerEmail,
        role: sharedBoardMembers.role,
        updatedAt: sharedBoards.updatedAt,
      })
      .from(sharedBoardMembers)
      .innerJoin(sharedBoards, eq(sharedBoards.id, sharedBoardMembers.boardId))
      .leftJoin(sharedBoardLinks, eq(sharedBoardLinks.boardId, sharedBoards.id))
      .where(
        and(
          eq(sharedBoardMembers.userId, userId),
          or(eq(sharedBoardMembers.role, "editor"), isLinkOn)
        )
      )
    return rows.map((r) => ({
      boardId: r.boardId,
      title: r.title,
      ownerEmail: r.ownerEmail,
      role: r.role as SharedBoardRole,
      updatedAt: r.updatedAt.toISOString(),
    }))
  })
}

/** Regenerate the single share link's token (owner). */
export async function regenerateLinkForUser(
  userId: string,
  boardId: string
): Promise<{ token: string } | null> {
  return withDb(async ({ db }) => {
    if (!(await requireBoardOwner(db, userId, boardId))) return null
    const token = await withFreshShareToken((candidate) =>
      changeLink(db, boardId, (tx) =>
        tx
          .update(sharedBoardLinks)
          .set({ token: candidate })
          .where(eq(sharedBoardLinks.boardId, boardId))
      )
    )
    return { token }
  })
}

/**
 * Replace the share link's token with a slug the owner picked. The previous
 * link stops working, the same as regenerating it.
 *
 * The slug is reserved for this owner for good (see `sharedBoardSlugs`).
 * Both that table and the `token` index are unique, so two owners cannot
 * race for one name.
 */
export async function updateLinkSlugForUser(
  userId: string,
  boardId: string,
  slug: string
): Promise<UpdateShareSlugResult> {
  if (!isValidShareSlug(slug)) return { ok: false, reason: "invalid" }
  return withDb(async ({ db }) => {
    if (!(await requireBoardOwner(db, userId, boardId))) {
      return { ok: false, reason: "not_found" }
    }
    try {
      return await changeLink(
        db,
        boardId,
        async (tx): Promise<UpdateShareSlugResult> => {
          // Returns no row when the name belongs to another owner.
          const reserved = await tx
            .insert(sharedBoardSlugs)
            .values({ slug, ownerUserId: userId })
            .onConflictDoUpdate({
              target: sharedBoardSlugs.slug,
              set: { ownerUserId: userId },
              setWhere: eq(sharedBoardSlugs.ownerUserId, userId),
            })
            .returning({ slug: sharedBoardSlugs.slug })
          if (reserved.length === 0) return { ok: false, reason: "taken" }

          const rows = await tx
            .update(sharedBoardLinks)
            .set({ token: slug })
            .where(eq(sharedBoardLinks.boardId, boardId))
            .returning({ token: sharedBoardLinks.token })
          return rows.length > 0
            ? { ok: true, token: rows[0].token }
            : { ok: false, reason: "not_found" }
        }
      )
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, reason: "taken" }
      throw error
    }
  })
}

/** Update the single share link's read/edit toggles (owner). */
export async function updateLinkTogglesForUser(
  userId: string,
  boardId: string,
  allowRead: boolean,
  allowEdit: boolean
): Promise<boolean> {
  return withDb(async ({ db }) => {
    if (!(await requireBoardOwner(db, userId, boardId))) return false
    await changeLink(db, boardId, (tx) =>
      tx
        .update(sharedBoardLinks)
        .set({ allowRead, allowEdit })
        .where(eq(sharedBoardLinks.boardId, boardId))
    )
    return true
  })
}

/** Pick the link preview's style (owner). */
export async function updateCoverStyleForUser(
  userId: string,
  boardId: string,
  coverStyle: ShareCoverStyle
): Promise<boolean> {
  return withDb(async ({ db }) => {
    if (!(await requireBoardOwner(db, userId, boardId))) return false
    const result = await changeLink(db, boardId, (tx) =>
      tx
        .update(sharedBoards)
        .set({ coverStyle })
        .where(eq(sharedBoards.id, boardId))
    )
    return (result.rowCount ?? 0) > 0
  })
}

export async function removeMemberForUser(
  userId: string,
  boardId: string,
  memberUserId: string
): Promise<boolean> {
  return withDb(async ({ db }) => {
    if (!(await requireBoardOwner(db, userId, boardId))) return false
    const result = await db
      .delete(sharedBoardMembers)
      .where(
        and(
          eq(sharedBoardMembers.boardId, boardId),
          eq(sharedBoardMembers.userId, memberUserId)
        )
      )
    return (result.rowCount ?? 0) > 0
  })
}

/** Boards owned by the caller (folderId → boardId map for "shared" badges). */
export async function listMySharedBoardsForUser(
  userId: string
): Promise<{ folderId: string; boardId: string; title: string }[]> {
  return withDb(async ({ db }) => {
    const rows = await db
      .select({
        boardId: sharedBoards.id,
        folderId: sharedBoards.folderId,
        title: currentTitle,
      })
      .from(sharedBoards)
      .where(eq(sharedBoards.ownerUserId, userId))
    return rows.map((r) => ({
      boardId: r.boardId,
      folderId: r.folderId,
      title: r.title,
    }))
  })
}
