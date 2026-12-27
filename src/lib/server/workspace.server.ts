import { and, eq, sql } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import { workspaces } from "@/lib/db/schema"
import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import { reconcileAssetRows } from "@/lib/server/assets.server"
import {
  publishWorkspaceVersion,
  readWorkspaceVersionMarker,
} from "@/lib/server/edge-kv.server"
import {
  hasWorkspaceItems,
  parseWorkspaceState,
  toConflictResult,
  toWorkspaceSnapshot,
} from "@/lib/server/workspace-helpers"
import type {
  SaveResult,
  WorkspaceSnapshot,
} from "@/lib/server/workspace-helpers"

export async function loadWorkspaceForUser(
  userId: string
): Promise<WorkspaceSnapshot | null> {
  return withDb(async ({ db }) => {
    const select = () =>
      db.select().from(workspaces).where(eq(workspaces.userId, userId)).limit(1)

    let rows = await select()
    if (rows.length === 0) {
      // First login. A concurrent request may insert first, so read it back.
      await db
        .insert(workspaces)
        .values({
          id: crypto.randomUUID(),
          userId,
          state: createEmptyState(),
          version: 1,
        })
        .onConflictDoNothing()
      rows = await select()
    }

    if (rows.length === 0) return null
    return toWorkspaceSnapshot(rows[0])
  })
}

/**
 * Cheap poll probe, answered from KV so an open tab does not wake Neon.
 * Falls back to the `version` column when KV has no marker.
 * Returns null when the user has no workspace row yet.
 */
export async function getWorkspaceVersionForUser(
  userId: string
): Promise<number | null> {
  const marker = await readWorkspaceVersionMarker(userId)
  if (marker !== null) return marker

  const version = await withDb(async ({ db }) => {
    const rows = await db
      .select({ version: workspaces.version })
      .from(workspaces)
      .where(eq(workspaces.userId, userId))
      .limit(1)
    return rows.at(0)?.version ?? null
  })
  if (version !== null) await publishWorkspaceVersion(userId, version)
  return version
}

export async function saveWorkspaceForUser(
  userId: string,
  input: {
    state: MarkxState
    baseVersion: number
    deletedImageIds?: string[]
  }
): Promise<SaveResult> {
  return withDb(async ({ db }) => {
    // Optimistic version check: a stale baseVersion must not replace
    // concurrent additions (e.g. an extension bookmark). The check is part of
    // the update itself, so a normal save never reads the old state back.
    const { saved, current } = await db.transaction(async (tx) => {
      const rows = await tx
        .update(workspaces)
        .set({
          state: input.state,
          version: input.baseVersion + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workspaces.userId, userId),
            eq(workspaces.version, input.baseVersion)
          )
        )
        .returning({
          version: workspaces.version,
          updatedAt: workspaces.updatedAt,
        })
      const row = rows.at(0)
      if (row) {
        await reconcileAssetRows(tx, userId, input.state, input.deletedImageIds)
        return { saved: row }
      }
      // The client merges with this snapshot and overwrites the cloud, so an
      // old one would lose edits. Hyperdrive never caches in a transaction.
      const currentRows = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)
      return { current: currentRows.at(0) }
    })

    if (saved) {
      await publishWorkspaceVersion(userId, saved.version)
      return {
        ok: true,
        version: saved.version,
        updatedAt: saved.updatedAt.toISOString(),
        state: input.state,
      }
    }
    return current
      ? toConflictResult(current)
      : { ok: false, reason: "error", message: "Workspace not found" }
  })
}

export async function importGuestWorkspaceForUser(
  userId: string,
  state: MarkxState
): Promise<SaveResult> {
  return withDb(async ({ db }) => {
    const outcome = await db.transaction(async (tx) => {
      const insertedRows = await tx
        .insert(workspaces)
        .values({
          id: crypto.randomUUID(),
          userId,
          state,
          version: 1,
        })
        .onConflictDoNothing()
        .returning()

      if (insertedRows.length > 0) {
        return { kind: "saved" as const, workspace: insertedRows[0] }
      }

      const currentRows = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)

      if (currentRows.length === 0) return { kind: "not_found" as const }
      const current = currentRows[0]
      if (hasWorkspaceItems(parseWorkspaceState(current.state))) {
        return { kind: "conflict" as const, workspace: current }
      }

      const updatedRows = await tx
        .update(workspaces)
        .set({
          state,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workspaces.id, current.id),
            eq(workspaces.version, current.version)
          )
        )
        .returning()

      if (updatedRows.length > 0) {
        return { kind: "saved" as const, workspace: updatedRows[0] }
      }

      const latestRows = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)
      return latestRows.length > 0
        ? { kind: "conflict" as const, workspace: latestRows[0] }
        : { kind: "not_found" as const }
    })

    if (outcome.kind === "not_found") {
      return { ok: false, reason: "error", message: "Workspace not found" }
    }
    if (outcome.kind === "conflict") {
      return toConflictResult(outcome.workspace)
    }
    await publishWorkspaceVersion(userId, outcome.workspace.version)
    return {
      ok: true,
      version: outcome.workspace.version,
      updatedAt: outcome.workspace.updatedAt.toISOString(),
      state,
    }
  })
}

export async function overwriteWorkspaceForUser(
  userId: string,
  input: { state: MarkxState; deletedImageIds?: string[] }
): Promise<SaveResult> {
  return withDb(async ({ db }) => {
    const updated = await db.transaction(async (tx) => {
      const rows = await tx
        .update(workspaces)
        .set({
          state: input.state,
          version: sql`${workspaces.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(workspaces.userId, userId))
        .returning({
          version: workspaces.version,
          updatedAt: workspaces.updatedAt,
        })

      if (rows.length === 0) return null
      await reconcileAssetRows(tx, userId, input.state, input.deletedImageIds)
      return rows[0]
    })

    if (updated) await publishWorkspaceVersion(userId, updated.version)
    return updated
      ? {
          ok: true,
          version: updated.version,
          updatedAt: updated.updatedAt.toISOString(),
          state: input.state,
        }
      : { ok: false, reason: "error", message: "Workspace not found" }
  })
}
