import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import { shotPath, smallTargets } from "./helpers"

const COLORS = ["yellow", "blue", "pink", "green", "orange", "purple"]

/** Three columns of notes, wider than any test window at 85%. */
const STATE = {
  hasOnboarded: true,
  zCounter: 20,
  folders: [
    { id: "f1", name: "Alpha", color: "blue", x: 0, y: 0, z: 1 },
    { id: "f2", name: "Beta", color: "pink", x: 260, y: 0, z: 2 },
  ],
  bookmarks: [],
  notes: Array.from({ length: 12 }, (_, i) => ({
    id: `n${i}`,
    folderId: null,
    content: `<p>Card ${i}</p>`,
    color: COLORS[i % COLORS.length],
    font: "sans",
    fontSize: "m",
    x: (i % 4) * 700,
    y: 260 + Math.floor(i / 4) * 400,
    z: 3 + i,
  })),
  images: [],
}

async function open(page: Page) {
  await page.addInitScript((json) => {
    localStorage.setItem("markx:guest-state-backup", json)
  }, JSON.stringify(STATE))
  await page.goto("/")
  await expect(card(page, "f1")).toBeVisible()
}

const card = (page: Page, id: string) =>
  page.locator(`[data-board-item="${id}"]`)
const dock = (page: Page) => page.getByRole("group", { name: "Zoom and map" })
const map = (page: Page) => page.locator("[data-minimap]")
const zoomButton = (page: Page) =>
  page.getByRole("button", { name: /^Zoom \d+%/ })

test("the map opens when the board is cut off and closes when it fits @desktop @tablet", async ({
  page,
}) => {
  await open(page)
  await expect(dock(page)).toHaveAttribute("data-map-open", "true")
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath("zoom-dock-open") })

  await dock(page).getByRole("button", { name: "Fit" }).click()
  await expect(dock(page)).toHaveAttribute("data-map-open", "false")
  await expect(card(page, "n11")).toBeInViewport({ ratio: 0.99 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath("zoom-dock-closed") })
  expect((await dock(page).boundingBox())!.height).toBeLessThan(60)

  await dock(page).getByRole("button", { name: "Zoom in" }).click()
  await dock(page).getByRole("button", { name: "Zoom in" }).click()
  await expect(dock(page)).toHaveAttribute("data-map-open", "true")
})

test("quick zoom clicks add up @desktop", async ({ page }) => {
  await open(page)
  await zoomButton(page).click()
  await page.getByRole("menuitemradio", { name: "100%", exact: true }).click()
  await expect(zoomButton(page)).toHaveAccessibleName("Zoom 100%")
  const zoomIn = dock(page).getByRole("button", { name: "Zoom in" })
  await zoomIn.dblclick()
  await expect(zoomButton(page)).toHaveAccessibleName("Zoom 156%")
  await dock(page).getByRole("button", { name: "Zoom out" }).dblclick()
  await expect(zoomButton(page)).toHaveAccessibleName("Zoom 100%")
})

test("clicking and dragging the map moves the board @desktop", async ({
  page,
}) => {
  await open(page)
  await expect(dock(page)).toHaveAttribute("data-map-open", "true")
  await page.waitForTimeout(400)
  const box = (await map(page).boundingBox())!
  await expect(card(page, "n11")).not.toBeInViewport()

  // Bottom right of the board: the last note.
  await page.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.85)
  await expect(card(page, "n11")).toBeInViewport({ ratio: 0.9 })
  await page.waitForTimeout(400)

  const before = (await card(page, "n11").boundingBox())!
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.8)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, {
    steps: 6,
  })
  await page.mouse.up()
  // Moving the view up and left moves the cards down and right.
  const after = (await card(page, "n11").boundingBox())!
  expect(after.x).toBeGreaterThan(before.x + 100)
  expect(after.y).toBeGreaterThan(before.y + 100)
  expect(after.width).toBeCloseTo(before.width, 0)
})

test("the dock has touch-sized buttons @tablet", async ({ page }) => {
  await open(page)
  expect(await smallTargets(page, '[aria-label="Zoom and map"]')).toEqual([])
})

test("phones keep the zoom pill instead of the dock @phone", async ({
  page,
}) => {
  await open(page)
  await expect(dock(page)).toHaveCount(0)
  await expect(zoomButton(page)).toBeVisible()
})
