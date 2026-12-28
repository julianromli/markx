import { nanoid } from "nanoid"

/**
 * Views of shared boards, collected in Workers KV and added to Postgres once a
 * day. Writing each one to Postgres kept the Neon compute awake for as long as
 * a public board had visitors.
 *
 * Every view is its own key, so visitors at the same time cannot overwrite
 * each other. The visitor's avatar seed is in the metadata, which a list
 * returns without reading the keys.
 */
const VIEW_PREFIX = "markx:board-view:"
/** The last day (UTC) whose views are in Postgres. */
const FLUSHED_KEY = "markx:board-views-flushed"
const DAY_MS = 24 * 60 * 60 * 1000
/** Days a missed cron run can catch up on. */
const KEPT_DAYS = 3
const MAX_SEED_LENGTH = 128

export type BoardViews = {
  boardId: string
  count: number
  /** Newest first. */
  seeds: string[]
}

type ViewMetadata = { seed: string; at: number }

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)

async function getKv(): Promise<KVNamespace> {
  const { env } = await import("cloudflare:workers")
  return env.OAUTH_KV
}

export async function noteBoardView(
  boardId: string,
  seed: string,
  now = Date.now()
): Promise<void> {
  const kv = await getKv()
  await kv.put(`${VIEW_PREFIX}${dayOf(now)}:${boardId}:${nanoid()}`, "", {
    expirationTtl: ((KEPT_DAYS + 1) * DAY_MS) / 1000,
    metadata: {
      seed: seed.slice(0, MAX_SEED_LENGTH),
      at: now,
    } satisfies ViewMetadata,
  })
}

async function listViews(
  kv: KVNamespace,
  prefix: string
): Promise<BoardViews[]> {
  const boards = new Map<string, ViewMetadata[]>()
  let cursor: string | undefined
  do {
    const page = await kv.list<ViewMetadata>({ prefix, cursor })
    for (const { name, metadata } of page.keys) {
      const boardId = name.split(":").at(-2)
      if (!boardId || !metadata) continue
      const views = boards.get(boardId)
      if (views) views.push(metadata)
      else boards.set(boardId, [metadata])
    }
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)
  return [...boards].map(([boardId, views]) => ({
    boardId,
    count: views.length,
    seeds: views.sort((a, b) => b.at - a.at).map((view) => view.seed),
  }))
}

/** Days not in Postgres yet, newest first, today included. */
async function pendingDays(kv: KVNamespace, now: number): Promise<string[]> {
  const flushed = (await kv.get(FLUSHED_KEY)) ?? ""
  return Array.from({ length: KEPT_DAYS + 1 }, (_, i) =>
    dayOf(now - i * DAY_MS)
  ).filter((day) => day > flushed)
}

/** Views of a board that Postgres does not count yet. */
export async function readPendingBoardViews(
  boardId: string,
  now = Date.now()
): Promise<Omit<BoardViews, "boardId">> {
  try {
    const kv = await getKv()
    const days = await Promise.all(
      (await pendingDays(kv, now)).map((day) =>
        listViews(kv, `${VIEW_PREFIX}${day}:${boardId}:`)
      )
    )
    const views = days.flat()
    return {
      count: views.reduce((sum, day) => sum + day.count, 0),
      seeds: views.flatMap((day) => day.seeds),
    }
  } catch (error) {
    console.warn("[markx views] could not read recent views", error)
    return { count: 0, seeds: [] }
  }
}

/**
 * Daily cron entry. Adds the views of every finished day with `save`, one day
 * at a time, and skips the database when there were none.
 */
export async function flushBoardViews(
  save: (views: BoardViews[]) => Promise<void>,
  now = Date.now()
): Promise<void> {
  const kv = await getKv()
  const today = dayOf(now)
  const finished = (await pendingDays(kv, now)).filter((day) => day < today)
  for (const day of finished.reverse()) {
    const views = await listViews(kv, `${VIEW_PREFIX}${day}:`)
    if (views.length > 0) await save(views)
    // Counted again tomorrow if this fails, so try twice.
    const markFlushed = () => kv.put(FLUSHED_KEY, day)
    await markFlushed().catch(markFlushed)
  }
}
