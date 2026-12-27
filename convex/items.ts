import { v } from "convex/values"
import type { Infer } from "convex/values"

/** Validators for board items. Keep in sync with `src/lib/markx/types.ts`. */

const layout = {
  itemId: v.string(),
  x: v.number(),
  y: v.number(),
  z: v.number(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
}

const noteFields = {
  content: v.string(),
  color: v.union(
    v.literal("yellow"),
    v.literal("blue"),
    v.literal("pink"),
    v.literal("green"),
    v.literal("orange"),
    v.literal("purple")
  ),
  font: v.union(
    v.literal("sans"),
    v.literal("serif"),
    v.literal("mono"),
    v.literal("hand")
  ),
  fontSize: v.union(
    v.literal("s"),
    v.literal("m"),
    v.literal("l"),
    v.literal("xl")
  ),
}

const note = { kind: v.literal("note"), ...layout, ...noteFields }
const bookmark = {
  kind: v.literal("bookmark"),
  ...layout,
  url: v.string(),
  title: v.string(),
  description: v.optional(v.string()),
}

/** An item as clients see it. */
export const clientItem = v.union(v.object(note), v.object(bookmark))
/** An item as stored. */
export const boardItem = v.union(
  v.object({ board: v.string(), ...note }),
  v.object({ board: v.string(), ...bookmark })
)

const itemPatch = v.object({
  itemId: v.string(),
  x: v.optional(v.number()),
  y: v.optional(v.number()),
  z: v.optional(v.number()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  content: v.optional(noteFields.content),
  color: v.optional(noteFields.color),
  font: v.optional(noteFields.font),
  fontSize: v.optional(noteFields.fontSize),
})

/**
 * One user action. Every operation carries absolute values, so applying it
 * twice is harmless; the client relies on that to resend after a crash.
 */
export const boardOp = v.union(
  v.object({ type: v.literal("create"), item: clientItem }),
  v.object({ type: v.literal("update"), patches: v.array(itemPatch) }),
  v.object({ type: v.literal("remove"), itemIds: v.array(v.string()) })
)

export type ClientItem = Infer<typeof clientItem>
export type ItemPatch = Infer<typeof itemPatch>
export type BoardOp = Infer<typeof boardOp>

/** Apply a patch. Note styling sent for a bookmark is dropped. */
export function patchItem<T extends ClientItem>(item: T, patch: ItemPatch): T {
  const { content, color, font, fontSize, ...shared } = patch
  const changes: Record<string, unknown> = item.kind === "note" ? patch : shared
  const defined = Object.entries(changes).filter(
    ([, value]) => value !== undefined
  )
  return { ...item, ...Object.fromEntries(defined) }
}
