import { and, eq, gte, inArray, isNull, lt, min, sql } from "drizzle-orm"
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

        await env.MARKX_BUCKET.delete(expired.map((row) => row.objectKey))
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

export type StoreResult =
  /** `usedBytes` is what the account uses now, with this file. */
  | { ok: true; usedBytes: number }
  | { ok: false; reason: "id_taken" | "storage_full" }

/**
 * Bytes an account stores, without the files in `exceptIds`. `live` files are in
 * use; `all` adds those that were removed or never made it to a board, which the
 * cleanup keeps for a while.
 */
const storageUse = (userId: string, exceptIds: string[]) => sql`
  select
    coalesce(sum(${assets.size}) filter (where ${assets.deletedAt} is null), 0) as live,
    coalesce(sum(${assets.size}), 0) as all_files
  from ${assets}
  where ${assets.userId} = ${userId}
    and ${assets.id} <> all(${sql.param(exceptIds)}::text[])`

/**
 * Whether `size` more bytes fit. Removed files do not count at first, so that
 * deleting makes room at once. They may take the same amount again, or an
 * account could fill the bucket with files it never puts on a board.
 */
const hasRoom = (size: number) =>
  sql`live + ${size}::bigint <= ${STORAGE_LIMIT_BYTES}::bigint and all_files + ${size}::bigint <= ${2 * STORAGE_LIMIT_BYTES}::bigint`

/** True when the account can store `size` more bytes. */
export async function hasStorageFor(
  db: Database,
  userId: string,
  size: number
): Promise<boolean> {
  const { rows } = await db.execute<{ fits: boolean }>(
    sql`select ${hasRoom(size)} as fits from (${storageUse(userId, [])}) used`
  )
  return rows[0].fits
}

/**
 * Claim an id before its file is uploaded, if the account has room for it.
 *
 * The row starts out soft-deleted, so an upload that breaks off is cleaned up
 * like a removed image. A file that is in use stays in use. Nothing is locked
 * afterwards: the upload can take minutes, and must not hold a connection.
 *
 * Uploads that start at the same moment do not see each other, so an account can
 * end up slightly over its limit.
 */
async function reserveAsset(
  userId: string,
  file: NewFile,
  onlyNew?: boolean
): Promise<StoreResult> {
  const objectKey = assetKey(userId, file.id)
  const onConflict = onlyNew
    ? sql`do nothing`
    : sql`(id) do update
        set size = excluded.size,
            -- Keep the cleanup away from a row that is about to expire.
            deleted_at = case when ${assets.deletedAt} is null then null else excluded.deleted_at end
        where ${assets.userId} = excluded.user_id and ${assets.objectKey} = excluded.object_key`
  const { rows } = await withDb(({ db }) =>
    db.execute<{ fits: boolean; reserved: boolean; used_bytes: number }>(sql`
      with used as (${storageUse(userId, [file.id])}),
      reserved as (
        insert into ${assets} (id, user_id, object_key, mime, size, deleted_at)
        select ${file.id}, ${userId}, ${objectKey}, ${file.mime}, ${file.size}::bigint, now()
        from used where ${hasRoom(file.size)}
        on conflict ${onConflict}
        returning id
      )
      select ${hasRoom(file.size)} as fits,
        exists (select 1 from reserved) as reserved,
        (live + ${file.size}::bigint)::float8 as used_bytes
      from used`)
  )
  const { fits, reserved, used_bytes } = rows[0]
  if (reserved) return { ok: true, usedBytes: used_bytes }
  return { ok: false, reason: fits ? "id_taken" : "storage_full" }
}

/** The caller's row of a file whose id was reserved. */
const ownAsset = (userId: string, id: string) =>
  and(
    eq(assets.id, id),
    eq(assets.userId, userId),
    eq(assets.objectKey, assetKey(userId, id))
  )

/**
 * Store an image under the user's private prefix and record the row.
 *
 * A `pending` asset stays soft-deleted: `reconcileAssetRows` restores it when a
 * board that uses it is saved, and the cleanup cron takes it otherwise.
 *
 * A failed upload leaves the file to the cleanup. Deleting it here could remove
 * the file of a retry that finished in the meantime.
 */
export async function uploadImageAssetForUser(
  userId: string,
  input: { imageId: string; file: Blob; pending?: boolean }
): Promise<StoreResult> {
  const { imageId, file, pending } = input
  const mime = file.type
  const reserved = await reserveAsset(userId, {
    id: imageId,
    mime,
    size: file.size,
  })
  if (!reserved.ok) return reserved

  const noteCleanup = () => noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)
  try {
    const { env } = await import("cloudflare:workers")
    await env.MARKX_BUCKET.put(assetKey(userId, imageId), file, {
      httpMetadata: { contentType: mime },
    })
    const stored = await withDb(({ db }) =>
      db
        .update(assets)
        .set(pending ? { mime } : { mime, deletedAt: null })
        .where(ownAsset(userId, imageId))
        .returning({ id: assets.id })
    )
    if (stored.length === 0) throw new Error("The reserved asset is gone")
  } catch (error) {
    await noteCleanup()
    throw error
  }
  if (pending) await noteCleanup()
  return reserved
}

/**
 * Store a large upload straight from the request, without holding it in
 * memory.
 */
export async function streamVideoAssetForUser(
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
  const reserved = await reserveAsset(
    userId,
    { id: assetId, mime, size },
    onlyNew
  )
  if (!reserved.ok) return reserved
  await noteAssetPurgeDue(Date.now() + ASSET_RETENTION_MS)

  const { env } = await import("cloudflare:workers")
  await env.MARKX_BUCKET.put(assetKey(userId, assetId), body, {
    httpMetadata: { contentType: mime },
  })
  // Deleted from the board meanwhile, or not saved to it yet: the row stays
  // pending, for the next save to restore or the cleanup to take.
  const onBoard = sql`exists (
    select 1 from ${workspaces}
    where ${workspaces.userId} = ${userId}
      and ${workspaces.state} @> jsonb_build_object('images', jsonb_build_array(
        jsonb_build_object('imageId', ${assetId}::text)
      ))
  )`
  const stored = await withDb(({ db }) =>
    db
      .update(assets)
      .set({
        mime,
        deletedAt: sql`case when ${onBoard} then null else ${assets.deletedAt} end`,
      })
      .where(ownAsset(userId, assetId))
      .returning({ id: assets.id })
  )
  if (stored.length === 0) throw new Error("The reserved asset is gone")
  return reserved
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
