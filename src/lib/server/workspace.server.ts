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
  assertWorkspaceEntityLimit,
  getEntitlementsForUser,
} from "@/lib/server/subscription.server"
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
      db
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)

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
    const snapshot = toWorkspaceSnapshot(rows[0])
    const entitlements = await getEntitlementsForUser(
      userId,
      snapshot.state,
      db
    )
    return { ...snapshot, entitlements }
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

async function enforceEntityLimitForUser(
  userId: string,
  state: MarkxState
): Promise<Extract<SaveResult, { reason: "entity_limit" }> | null> {
  const entitlements = await getEntitlementsForUser(userId, state)
  const check = assertWorkspaceEntityLimit(entitlements, state)
  if (check.ok) return null
  return {
    ok: false,
    reason: "entity_limit",
    entityCount: check.count,
    limit: check.limit,
    message: `Free plan is limited to ${check.limit} items. Upgrade to Pro or remove items.`,
  }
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
    const entitlements = await getEntitlementsForUser(userId, undefined, db)
    const limit = assertWorkspaceEntityLimit(entitlements, input.state)

    // Optimistic version check: a stale baseVersion must not replace
    // concurrent additions (e.g. an extension bookmark). The check is part of
    // the update itself, so a normal save never reads the old state back.
    if (limit.ok) {
      const saved = await db.transaction(async (tx) => {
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
        if (!row) return null
        await reconcileAssetRows(tx, userId, input.state, input.deletedImageIds)
        return row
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
    }

    // Not saved. The client 3-way-merges against this snapshot and retries.
    const current = (
      await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)
    ).at(0)
    if (!current) {
      return { ok: false, reason: "error", message: "Workspace not found" }
    }
    // A conflict goes first: the merged state may fit the limit.
    if (limit.ok || current.version !== input.baseVersion) {
      return toConflictResult(current)
    }
    return {
      ok: false,
      reason: "entity_limit",
      entityCount: limit.count,
      limit: limit.limit,
      message: `Free plan is limited to ${limit.limit} items. Upgrade to Pro or remove items.`,
    }
  })
}

export async function importGuestWorkspaceForUser(
  userId: string,
  state: MarkxState
): Promise<SaveResult> {
  const limitError = await enforceEntityLimitForUser(userId, state)
  if (limitError) return limitError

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
  const limitError = await enforceEntityLimitForUser(userId, input.state)
  if (limitError) return limitError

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
