import { and, eq, sql } from "drizzle-orm"

import { withDb } from "@/lib/db/client"
import { workspaces } from "@/lib/db/schema"
import { createEmptyState } from "@/lib/markx/seed"
import type { MarkxState } from "@/lib/markx/types"
import { reconcileAssetRows } from "@/lib/server/assets.server"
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
    await db
      .insert(workspaces)
      .values({
        id: crypto.randomUUID(),
        userId,
        state: createEmptyState(),
        version: 1,
      })
      .onConflictDoNothing()

    const rows = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.userId, userId))
      .limit(1)

    if (rows.length === 0) return null
    return toWorkspaceSnapshot(rows[0])
  })
}

/**
 * Cheap poll probe: read only `version` (no JSONB state).
 * Returns null when the user has no workspace row yet.
 */
export async function getWorkspaceVersionForUser(
  userId: string
): Promise<number | null> {
  return withDb(async ({ db }) => {
    const rows = await db
      .select({ version: workspaces.version })
      .from(workspaces)
      .where(eq(workspaces.userId, userId))
      .limit(1)
    if (rows.length === 0) return null
    return rows[0].version
  })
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
    const outcome = await db.transaction(async (tx) => {
      const currentRows = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)
        .for("update")

      if (currentRows.length === 0) {
        return { kind: "not_found" as const }
      }

      const current = currentRows[0]
      // Optimistic version check: a stale baseVersion must not replace
      // concurrent additions (e.g. an extension bookmark). The client
      // 3-way-merges against this snapshot and retries.
      if (current.version !== input.baseVersion) {
        return { kind: "conflict" as const, workspace: current }
      }
      const stateToWrite = input.state

      const rows = await tx
        .update(workspaces)
        .set({
          state: stateToWrite,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(workspaces.id, current.id),
            eq(workspaces.version, current.version)
          )
        )
        .returning({
          version: workspaces.version,
          updatedAt: workspaces.updatedAt,
          state: workspaces.state,
        })

      if (rows.length === 0) {
        return { kind: "race" as const }
      }

      await reconcileAssetRows(tx, userId, stateToWrite, input.deletedImageIds)
      return {
        kind: "saved" as const,
        version: rows[0].version,
        updatedAt: rows[0].updatedAt,
        state: stateToWrite,
      }
    })

    if (outcome.kind === "not_found") {
      return { ok: false, reason: "error", message: "Workspace not found" }
    }
    if (outcome.kind === "conflict") {
      return toConflictResult(outcome.workspace)
    }
    if (outcome.kind === "race") {
      // Another writer changed the row between SELECT FOR UPDATE and UPDATE.
      // Extremely rare under row lock; surface as conflict so the client retries.
      const cloudRows = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.userId, userId))
        .limit(1)
      return cloudRows.length > 0
        ? toConflictResult(cloudRows[0])
        : { ok: false, reason: "error", message: "Workspace not found" }
    }

    return {
      ok: true,
      version: outcome.version,
      updatedAt: outcome.updatedAt.toISOString(),
      state: outcome.state,
    }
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
