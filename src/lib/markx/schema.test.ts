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

it("keeps shortcuts to boards, and drops a path to anywhere else", () => {
  const folder = { name: "F", x: 0, y: 0, z: 1 }
  const { folders } = markxStateSchema.parse({
    ...createEmptyState(),
    folders: ["/s/design", "/b/1-2", "//evil.test", "/s/a/../../x"].map(
      (shortcutTo, id) => ({ ...folder, id: String(id), shortcutTo })
    ),
  })
  expect(folders.map((item) => item.shortcutTo)).toEqual([
    "/s/design",
    "/b/1-2",
    undefined,
    undefined,
  ])
})
