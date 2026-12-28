import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

const note = (id: string, folderId: string, x: number, y: number) => ({
  id,
  folderId,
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
  folders: [
    { id: "a", name: "Alpha", x: 0, y: 0, z: 1 },
    { id: "b", name: "Beta", x: 300, y: 0, z: 2 },
  ],
  bookmarks: [],
  notes: [
    note("a1", "a", 0, 0),
    note("a2", "a", 3000, 2000),
    note("b1", "b", 0, 0),
  ],
  images: [],
}

async function open(page: Page, path: string, state: object = STATE) {
  await page.addInitScript((json) => {
    if (sessionStorage.getItem("seeded")) return
    sessionStorage.setItem("seeded", "1")
    localStorage.setItem("markx:guest-state-backup", json)
  }, JSON.stringify(state))
  await page.goto(path)
  await expect(card(page, path === "/" ? "a" : "a1")).toBeVisible()
}

const card = (page: Page, id: string) =>
  page.locator(`[data-board-item="${id}"]`)

/** Where a card is on screen, which tells both the pan and the zoom. */
async function spot(page: Page, id: string) {
  const box = await card(page, id).boundingBox()
  if (!box) throw new Error(`${id} has no box`)
  return [box.x, box.y, box.width].map(Math.round)
}

async function wheel(page: Page, x: number, y: number) {
  await page.mouse.move(700, 600)
  const before = await spot(page, (await firstId(page))!)
  await page.mouse.wheel(x, y)
  await expect
    .poll(async () => spot(page, (await firstId(page))!))
    .not.toEqual(before)
}

const firstId = (page: Page) =>
  page.locator("[data-board-item]").first().getAttribute("data-board-item")

const zoomButton = (page: Page) =>
  page.getByRole("button", { name: /^Zoom \d+%/ })

test("each board reopens where it was left @desktop", async ({ page }) => {
  await open(page, "/")
  const homeDefault = await spot(page, "a")
  await wheel(page, 150, 120)
  const home = await spot(page, "a")
  expect(home).not.toEqual(homeDefault)

  // A first visit starts at the default, not at Home's camera.
  await card(page, "a").dblclick()
  await expect(card(page, "a1")).toBeVisible()
  expect((await spot(page, "a1")).slice(0, 2)).toEqual(homeDefault.slice(0, 2))

  await wheel(page, 2500, 1700)
  await page.keyboard.down("Control")
  await wheel(page, 0, 30)
  await page.keyboard.up("Control")
  const folder = await spot(page, "a2")
  const zoom = await zoomButton(page).textContent()
  expect(zoom).not.toContain("85")

  await page.goBack()
  await expect(card(page, "a")).toBeVisible()
  expect(await spot(page, "a")).toEqual(home)
  await expect(zoomButton(page)).toContainText("85")

  await page.goForward()
  await expect(card(page, "a2")).toBeVisible()
  expect(await spot(page, "a2")).toEqual(folder)
  await expect(zoomButton(page)).toHaveText(zoom!)

  await page.reload()
  await expect(card(page, "a2")).toBeVisible()
  expect(await spot(page, "a2")).toEqual(folder)
})

test("another folder does not inherit the camera @desktop", async ({
  page,
}) => {
  await open(page, "/folder/a")
  const start = await spot(page, "a1")
  await wheel(page, 2500, 1700)
  const left = await spot(page, "a2")

  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("combobox").fill("Beta")
  await page.getByRole("option", { name: /Beta/ }).first().click()
  await expect(card(page, "b1")).toBeInViewport()
  expect(await spot(page, "b1")).toEqual(start)

  await page.goBack()
  await expect(card(page, "a2")).toBeInViewport()
  expect(await spot(page, "a2")).toEqual(left)
})

test("search centers its item over the remembered camera @desktop", async ({
  page,
}) => {
  await open(page, "/folder/a")
  await wheel(page, 300, 200)
  await page.goto("/")
  await expect(card(page, "a")).toBeVisible()
  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("combobox").fill("Card a2")
  await page
    .getByRole("option", { name: /Card a2/ })
    .first()
    .click()
  await expect(card(page, "a2")).toBeInViewport({ ratio: 0.99 })
})

test("a remembered view without items fits the board @desktop", async ({
  page,
}) => {
  await open(page, "/folder/a")
  await wheel(page, -9000, -9000)
  await page.reload()
  await expect(card(page, "a1")).toBeInViewport({ ratio: 0.99 })
  await expect(card(page, "a2")).toBeInViewport({ ratio: 0.99 })
})

test("a phone reopens a board where it was left @phone", async ({ page }) => {
  await open(page, "/")
  // First visit: fitted.
  await expect(card(page, "a")).toBeInViewport({ ratio: 0.99 })
  await expect(card(page, "b")).toBeInViewport({ ratio: 0.99 })

  const fitted = await spot(page, "a")
  await page.mouse.move(fitted[0] + 10, fitted[1] + 10)
  await page.keyboard.down("Control")
  await page.mouse.wheel(0, -15)
  await page.keyboard.up("Control")
  await expect.poll(() => spot(page, "a")).not.toEqual(fitted)

  const left = await spot(page, "a")
  await page.reload()
  await expect(card(page, "a")).toBeVisible()
  expect(await spot(page, "a")).toEqual(left)
})
