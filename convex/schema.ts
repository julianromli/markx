import { defineSchema, defineTable } from "convex/server"

import { boardItem } from "./items"

export default defineSchema({
  // One document per card, so two people editing different cards, or different
  // fields of one card, never overwrite each other.
  items: defineTable(boardItem).index("by_board_and_itemId", [
    "board",
    "itemId",
  ]),
})
