import { expect, it } from "vitest"

import { markxStateSchema } from "./schema"
import { createEmptyState } from "./state"

it("opens a workspace that has a folder color it does not know", () => {
  const folder = { name: "F", x: 0, y: 0, z: 1 }
  const { folders } = markxStateSchema.parse({
    ...createEmptyState(),
    folders: [
      { ...folder, id: "a", color: "pink" },
      { ...folder, id: "b", color: "teal" },
      { ...folder, id: "c" },
    ],
  })
  expect(folders.map((item) => item.color)).toEqual([
    "pink",
    undefined,
    undefined,
  ])
})
