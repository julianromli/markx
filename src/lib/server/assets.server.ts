import {
  and,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  min,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm"
import type { SQL } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import type { Database } from "@/lib/db/client"
import { assets, workspaces } from "@/lib/db/schema"
import { imageAssetIds } from "@/lib/markx/board-items"
import {
  ASSET_RETENTION_MS,
  STORAGE_LIMIT_BYTES,
} from "@/lib/markx/image-limits"
import { filterDeletedImageIdsForState } from "@/lib/markx/merge-workspace"
import type { MarkxState } from "@/lib/markx/types"
import { ASSET_CLEANUP_BATCH, assetKey } from "@/lib/server/asset-helpers"
import {
  noteAssetPurgeDue,
  readAssetPurgeDue,
  resetAssetPurgeDue,
} from "@/lib/server/edge-kv.server"

type AssetMutationDb = Pick<Database, "update">

const purgeCutoff = () => new Date(Date.now() - ASSET_RETENTION_MS)

/** The caller's assets among `ids` that are not marked as deleted yet. */
function liveAssets(userId: string, ids: string[]): SQL | undefined {
  return and(
    eq(assets.userId, userId),
    // Marking again would make an expired row look restorable.
    isNull(assets.deletedAt),
    inArray(assets.id, ids)
  )
}

/**
 * The caller's soft-deleted assets among `ids` that can still be restored.
 *
 * Rows past the retention period cannot: the cron may already have deleted
 * their objects. The client uploads those images again.
 */
function restorableAssets(userId: string, ids: string[]): SQL | undefined {
  return and(
    eq(assets.userId, userId),
    gte(assets.deletedAt, purgeCutoff()),
    inArray(assets.id, ids)
  )
}

/**
 * Match asset rows to the workspace state being written, in the same
 * transaction: soft-delete the removed images, and restore any the state
 * still refers to. Undoing a delete brings an image back after its assets
 * were marked, and without the restore the cleanup cron would remove them.
 */
export async function reconcileAssetRows(
  db: AssetMutationDb,
  userId: string,
  state: MarkxState,
  deletedImageIds: string[] | undefined
): Promise<void> {
  const removed = filterDeletedImageIdsForState(deletedImageIds, state)
  if (removed.length > 0) {
    await db
      .update(assets)
      .set({ deletedAt: new Date() })
      .where(liveAssets(userId, removed))
    await noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)
  }

  const referenced = state.images.flatMap(imageAssetIds)
  if (referenced.length > 0) {
    await db
      .update(assets)
      .set({ deletedAt: null })
      .where(restorableAssets(userId, referenced))
  }
}

/**
 * Replace a workspace that is still at `baseVersion`, and match its asset rows
 * like {@link reconcileAssetRows}. Returns undefined when the version moved on,
 * and then changes nothing.
 *
 * This is what every autosave runs, so it is a single statement: one round
 * trip, and Postgres commits or undoes all of it.
 */
export async function writeWorkspaceAt(
  db: Database,
  userId: string,
  input: { state: MarkxState; baseVersion: number; deletedImageIds?: string[] }
): Promise<{ version: number; updatedAt: Date } | undefined> {
  const { state, baseVersion } = input
  const saved = db.$with("saved").as(
    db
      .update(workspaces)
      .set({ state, version: baseVersion + 1, updatedAt: new Date() })
      .where(
        and(eq(workspaces.userId, userId), eq(workspaces.version, baseVersion))
      )
      .returning({
        version: workspaces.version,
        updatedAt: workspaces.updatedAt,
      })
  )
  const isSaved = sql`exists (select 1 from ${saved})`
  const removed = filterDeletedImageIdsForState(input.deletedImageIds, state)
  const referenced = state.images.flatMap(imageAssetIds)

  // Postgres runs these updates although nothing selects from them. They never
  // touch the same row: an image that the state refers to is not removed.
  const assetUpdates = []
  if (removed.length > 0) {
    assetUpdates.push(
      db.$with("removed").as(
        db
          .update(assets)
          .set({ deletedAt: new Date() })
          .where(and(isSaved, liveAssets(userId, removed)))
          .returning({ id: assets.id })
      )
    )
  }
  if (referenced.length > 0) {
    assetUpdates.push(
      db.$with("restored").as(
        db
          .update(assets)
          .set({ deletedAt: null })
          .where(and(isSaved, restorableAssets(userId, referenced)))
          .returning({ id: assets.id })
      )
    )
  }
  const rows = await db
    .with(saved, ...assetUpdates)
    .select()
    .from(saved)
  const row = rows.at(0)
  if (row && removed.length > 0) {
    await noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)
  }
  return row
}

/**
 * Daily cron entry. Skips the database, and so a Neon wake, on days when no
 * asset is due. Sundays always run, in case KV lost the due time.
 */
export async function cleanupExpiredAssetsIfDue(now: Date): Promise<void> {
  if (now.getUTCDay() !== 0) {
    const dueAt = await readAssetPurgeDue()
    if (dueAt === null || dueAt > now.getTime()) return
  }
  await cleanupExpiredAssets()
}

/**
 * Purge assets removed longer ago than the retention period.
 *
 * Saves never restore these rows, so only a new upload can compete. Each
 * batch keeps its rows locked while the objects are deleted: an upload either
 * holds the row first, and the batch skips it, or finds it gone and retries.
 * If R2 or the database fails, the rows stay expired for the next run.
 */
export async function cleanupExpiredAssets(): Promise<void> {
  const { env } = await import("cloudflare:workers")
  const cutoff = purgeCutoff()

  await withDb(async ({ db }) => {
    let purged: number
    do {
      purged = await db.transaction(async (tx) => {
        const expired = await tx
          .select({ id: assets.id, objectKey: assets.objectKey })
          .from(assets)
          .where(lt(assets.deletedAt, cutoff))
          .limit(ASSET_CLEANUP_BATCH)
          .for("update", { skipLocked: true })
        if (expired.length === 0) return 0

        // Accounts can share one stored file. The last of them deletes it.
        const keys = [...new Set(expired.map((row) => row.objectKey))]
        const kept = await tx
          .selectDistinct({ objectKey: assets.objectKey })
          .from(assets)
          .where(
            and(
              inArray(assets.objectKey, keys),
              notInArray(
                assets.id,
                expired.map((row) => row.id)
              )
            )
          )
        const inUse = new Set(kept.map((row) => row.objectKey))
        const unused = keys.filter((key) => !inUse.has(key))
        if (unused.length > 0) await env.MARKX_BUCKET.delete(unused)
        await tx.delete(assets).where(
          inArray(
            assets.id,
            expired.map((row) => row.id)
          )
        )
        return expired.length
      })
    } while (purged > 0)

    const [next] = await db
      .select({ deletedAt: min(assets.deletedAt) })
      .from(assets)
    // With nothing left, still look again in a week: a save that is committing
    // a delete right now is not visible here, and relies on this time.
    await resetAssetPurgeDue(
      (next.deletedAt?.getTime() ?? Date.now()) + ASSET_RETENTION_MS
    )
  })
}

type NewFile = { id: string; mime: string; size: number }

type ReserveFailure = "id_taken" | "storage_full"

export type StoreResult =
  /** `usedBytes` is what the account uses now, with this file. */
  { ok: true; usedBytes: number } | { ok: false; reason: ReserveFailure }

/**
 * Claim ids before their files are stored, if the account has room for all.
 *
 * The rows start out soft-deleted, so an upload that breaks off is cleaned up
 * like a removed image. A file that is in use stays in use. Nothing is locked
 * afterwards: an upload can take minutes, and must not hold a connection.
 *
 * Removed files do not count toward the limit at first, so that deleting makes
 * room at once. They may take the same amount again, or an account could fill
 * the bucket with files it never puts on a board.
 */
export async function reserveAssets(
  db: Database,
  userId: string,
  files: NewFile[],
  options?: {
    /** Refuse an id that was used before, even by an upload that broke off. */
    onlyNew?: boolean
  }
): Promise<StoreResult> {
  const ids = files.map((file) => file.id)
  const size = files.reduce((sum, file) => sum + file.size, 0)

  return db.transaction(async (tx) => {
    // One at a time per account, or uploads that start together would not see
    // each other. Only reservations wait here, never saves or uploads.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`assets:${userId}`}, 0))`
    )
    const [used] = await tx
      .select({
        live: sql`coalesce(sum(${assets.size}) filter (
          where ${assets.userId} = ${userId} and ${assets.deletedAt} is null
            and ${notInArray(assets.id, ids)}
        ), 0)`.mapWith(Number),
        all: sql`coalesce(sum(${assets.size}) filter (
          where ${assets.userId} = ${userId} and ${notInArray(assets.id, ids)}
        ), 0)`.mapWith(Number),
        taken: sql<boolean>`coalesce(bool_or(${inArray(assets.id, ids)}
          and ${options?.onlyNew ? sql`true` : ne(assets.userId, userId)}), false)`,
      })
      .from(assets)
      .where(or(eq(assets.userId, userId), inArray(assets.id, ids)))
    if (used.taken) return { ok: false, reason: "id_taken" }
    const usedBytes = used.live + size
    if (
      usedBytes > STORAGE_LIMIT_BYTES ||
      used.all + size > 2 * STORAGE_LIMIT_BYTES
    ) {
      return { ok: false, reason: "storage_full" }
    }

    const reserved = await tx
      .insert(assets)
      .values(
        files.map((file) => ({
          ...file,
          userId,
          objectKey: assetKey(userId, file.id),
          deletedAt: new Date(),
        }))
      )
      .onConflictDoUpdate({
        target: assets.id,
        set: {
          // Until the upload is done, either file may be the stored one.
          size: sql`greatest(${assets.size}, excluded.size)`,
          // Keep the cleanup away from a row that is about to expire.
          deletedAt: sql`case when ${assets.deletedAt} is null then null
            else excluded.deleted_at end`,
        },
        setWhere: eq(assets.userId, userId),
      })
      .returning({ id: assets.id })
    // Another account took the id just now.
    if (reserved.length < files.length) {
      return { ok: false, reason: "id_taken" }
    }
    return { ok: true, usedBytes }
  })
}

/**
 * Store a file under the user's private prefix and record the row.
 *
 * The file is in use once a board has it. When it was deleted meanwhile, or the
 * board is not saved yet, the row stays soft-deleted, for the next save to
 * restore (`reconcileAssetRows`) or the cleanup to take.
 *
 * A failed upload leaves the file to the cleanup. Deleting it here could remove
 * the file of a retry that finished in the meantime.
 */
async function storeAsset(
  userId: string,
  file: NewFile,
  body: Blob | ReadableStream,
  onlyNew?: boolean
): Promise<StoreResult> {
  const { id, mime, size } = file
  const reserved = await withDb(({ db }) =>
    reserveAssets(db, userId, [file], { onlyNew })
  )
  if (!reserved.ok) return reserved
  await noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)

  const { env } = await import("cloudflare:workers")
  await env.MARKX_BUCKET.put(assetKey(userId, id), body, {
    httpMetadata: { contentType: mime },
  })

  const isOnBoard = or(
    ...(["imageId", "thumbId", "clipId"] as const).map(
      (key) =>
        sql`${workspaces.state} @> jsonb_build_object('images', jsonb_build_array(
          jsonb_build_object(${key}::text, ${id}::text)
        ))`
    )
  )
  const stored = await withDb(({ db }) =>
    db
      .update(assets)
      .set({
        // The row may still point at a file shared with another account.
        objectKey: assetKey(userId, id),
        mime,
        size,
        deletedAt: sql`case when exists (
          select 1 from ${workspaces}
          where ${workspaces.userId} = ${userId} and ${isOnBoard}
        ) then null else ${assets.deletedAt} end`,
      })
      .where(and(eq(assets.id, id), eq(assets.userId, userId)))
      .returning({ id: assets.id })
  )
  if (stored.length === 0) throw new Error("The reserved asset is gone")
  return reserved
}

export function uploadImageAssetForUser(
  userId: string,
  input: {
    imageId: string
    file: Blob
    /** Refuse an id that was used before, even by an upload that broke off. */
    onlyNew?: boolean
  }
): Promise<StoreResult> {
  const { imageId, file, onlyNew } = input
  return storeAsset(
    userId,
    { id: imageId, mime: file.type, size: file.size },
    file,
    onlyNew
  )
}

/**
 * Store a large upload straight from the request, without holding it in
 * memory.
 */
export function streamVideoAssetForUser(
  userId: string,
  input: {
    assetId: string
    mime: string
    size: number
    body: ReadableStream
    /** Refuse an id that was used before, even by an upload that broke off. */
    onlyNew?: boolean
  }
): Promise<StoreResult> {
  const { assetId, mime, size, body, onlyNew } = input
  return storeAsset(userId, { id: assetId, mime, size }, body, onlyNew)
}

/**
 * Private response for an asset row the caller may read (404 without one).
 * Streams from R2, so the object's size never counts against Worker memory.
 */
export async function streamPrivateAsset(
  row: { objectKey: string; mime: string } | undefined
): Promise<Response> {
  const { env } = await import("cloudflare:workers")
  const object = row ? await env.MARKX_BUCKET.get(row.objectKey) : null
  if (!row || !object) return new Response("Not Found", { status: 404 })

  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? row.mime,
      "Content-Length": String(object.size),
      // The client keeps its own copy.
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

export type StoredAsset = { objectKey: string; mime: string }

export async function findAssetForUser(
  userId: string,
  imageId: string
): Promise<StoredAsset | undefined> {
  const rows = await withDb(({ db }) =>
    db
      .select({ objectKey: assets.objectKey, mime: assets.mime })
      .from(assets)
      .where(
        and(
          eq(assets.id, imageId),
          eq(assets.userId, userId),
          isNull(assets.deletedAt)
        )
      )
      .limit(1)
  )
  return rows.at(0)
}

/** {@link findAssetForUser} of several at once; missing ones are left out. */
export async function findAssetsForUser(
  userId: string,
  assetIds: string[]
): Promise<Map<string, StoredAsset>> {
  const rows = await withDb(({ db }) =>
    db
      .select({
        id: assets.id,
        objectKey: assets.objectKey,
        mime: assets.mime,
      })
      .from(assets)
      .where(
        and(
          inArray(assets.id, assetIds),
          eq(assets.userId, userId),
          isNull(assets.deletedAt)
        )
      )
  )
  return new Map(rows.map(({ id, ...asset }) => [id, asset]))
}

export async function fetchImageAssetForUser(
  userId: string,
  imageId: string
): Promise<Response> {
  return streamPrivateAsset(await findAssetForUser(userId, imageId))
}
