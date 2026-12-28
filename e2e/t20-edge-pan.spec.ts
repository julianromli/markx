import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import { touch, touchDrag } from "./helpers"

const note = (id: string, x: number, y: number) => ({
  id,
  folderId: "a",
  content: `<p>Card ${id}</p>`,
  color: "yellow",
  font: "sans",
  fontSize: "m",
  x,
  y,
  z: 1,
})

const STATE = {
  hasOnboarded: true,
  zCounter: 9,
  folders: [{ id: "a", name: "Alpha", x: 0, y: 0, z: 1 }],
  bookmarks: [],
  notes: [note("n1", 200, 200), note("n2", 600, 200), note("still", 600, 550)],
  images: [],
}

async function open(page: Page) {
  await page.addInitScript((json) => {
    localStorage.setItem("markx:guest-state-backup", json)
  }, JSON.stringify(STATE))
  await page.goto("/folder/a")
  await expect(card(page, "n1")).toBeVisible()
}

const card = (page: Page, id: string) =>
  page.locator(`[data-board-item="${id}"]`)

async function at(page: Page, id: string) {
  const box = await card(page, id).boundingBox()
  if (!box) throw new Error(`${id} has no box`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** From one card to another: does not change when the view moves. */
async function gap(page: Page, from: string, to: string) {
  const [a, b] = [await at(page, from), await at(page, to)]
  return { x: Math.round(b.x - a.x), y: Math.round(b.y - a.y) }
}

/** Pick up a card by its middle and hold it at a point. */
async function holdAt(page: Page, id: string, x: number, y: number) {
  const from = await at(page, id)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 8 })
}

test("holding an item at the top scrolls the board up @desktop", async ({
  page,
}) => {
  await open(page)
  const before = await gap(page, "still", "n1")
  const start = await at(page, "still")
  await holdAt(page, "n1", 500, 52)
  await expect
    .poll(async () => (await at(page, "still")).y)
    .toBeGreaterThan(start.y + 300)
  // Back inside: the board stops and the item is where the pointer is.
  await page.mouse.move(500, 300, { steps: 4 })
  await page.waitForTimeout(100)
  const held = await at(page, "n1")
  expect(held.x).toBeCloseTo(500, 0)
  expect(held.y).toBeCloseTo(300, 0)
  const rest = await at(page, "still")
  await page.waitForTimeout(200)
  expect(await at(page, "still")).toEqual(rest)

  const shown = await gap(page, "still", "n1")
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await gap(page, "still", "n1")).toEqual(shown)
  expect(shown.y).toBeLessThan(before.y - 300)

  // One drag, one undo.
  await page.keyboard.press("ControlOrMeta+z")
  await expect.poll(() => gap(page, "still", "n1")).toEqual(before)
})

test("several items move together at the right edge @desktop", async ({
  page,
}) => {
  await open(page)
  const between = await gap(page, "n1", "n2")
  const start = await at(page, "still")
  const second = await at(page, "n2")
  await page.keyboard.down("Control")
  await page.mouse.click(
    ...(Object.values(await at(page, "n1")) as [number, number])
  )
  await page.mouse.click(second.x, second.y)
  await page.keyboard.up("Control")
  await page.waitForTimeout(400)
  await holdAt(page, "n2", 1278, 300)
  await expect
    .poll(async () => (await at(page, "still")).x)
    .toBeLessThan(start.x - 200)
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await gap(page, "n1", "n2")).toEqual(between)
})

test("Escape during a drag puts the item and the view back @desktop", async ({
  page,
}) => {
  await open(page)
  const item = await at(page, "n1")
  const view = await at(page, "still")
  await holdAt(page, "n1", 500, 52)
  await expect
    .poll(async () => (await at(page, "still")).y)
    .toBeGreaterThan(view.y + 100)
  await page.keyboard.press("Escape")
  await expect.poll(() => at(page, "n1")).toEqual(item)
  await page.mouse.move(700, 400, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect(await at(page, "n1")).toEqual(item)
  expect(await at(page, "still")).toEqual(view)
})

test("dragging to the trash deletes without scrolling @desktop", async ({
  page,
}) => {
  await open(page)
  const view = await at(page, "still")
  const box = (await page.getByRole("button", { name: "Trash" }).boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await holdAt(page, "n1", x, y)
  await page.waitForTimeout(500)
  expect(await at(page, "still")).toEqual(view)
  await page.mouse.up()
  await expect(card(page, "n1")).toHaveCount(0)
})

test("scrolling during a drag keeps the item under the pointer @desktop", async ({
  page,
}) => {
  await open(page)
  const view = await at(page, "still")
  await holdAt(page, "n1", 500, 400)
  await page.mouse.wheel(0, 200)
  await expect
    .poll(async () => (await at(page, "still")).y)
    .toBeCloseTo(view.y - 200, 0)
  const held = await at(page, "n1")
  expect(held.y).toBeCloseTo(400, 0)
  await page.mouse.up()
  await page.waitForTimeout(100)
  expect((await at(page, "n1")).y).toBeCloseTo(400, 0)
})

test("a finger at the edge scrolls the board @phone", async ({ page }) => {
  await open(page)
  const from = await at(page, "n1")
  const view = await at(page, "still")
  const main = (await page.locator("main").boundingBox())!
  const to = { x: from.x, y: main.y + 4 }
  const session = await touchDrag(page, from, to)
  await expect
    .poll(async () => (await at(page, "still")).y)
    .toBeGreaterThan(view.y + 100)
  const held = await at(page, "n1")
  expect(held.x).toBeCloseTo(to.x, 0)
  expect(held.y).toBeCloseTo(to.y, 0)
  await touch(session, "touchEnd", [])
  await page.waitForTimeout(100)
  const y = (await at(page, "n1")).y
  expect(y).toBeCloseTo(to.y, 0)
})
