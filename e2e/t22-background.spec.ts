import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import { BOARD_CAMERAS_KEY } from "../src/lib/markx/board-camera"
import { BOARD_THEME_KEY } from "../src/lib/markx/board-theme"
import { openBoard, shotPath } from "./helpers"

const board = (page: Page) => page.getByRole("group", { name: "Board" })
const rulers = (page: Page) => page.locator("canvas[data-ruler]")

/** What a ruler shows, to tell whether it was drawn again. */
const pixels = (page: Page, side: string) =>
  page
    .locator(`canvas[data-ruler="${side}"]`)
    .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())

test("the background changes and is remembered @desktop", async ({ page }) => {
  await openBoard(page)
  await expect(board(page)).toHaveAttribute("data-board-theme", "dots")
  await expect(rulers(page)).toHaveCount(0)

  await page.getByRole("button", { name: "Background" }).click()
  await page.getByRole("radio", { name: "Blue mat" }).check()
  await expect(board(page)).toHaveAttribute("data-board-theme", "blue-mat")
  await expect(rulers(page)).toHaveCount(4)
  await page.waitForTimeout(300)
  await page.screenshot({ path: shotPath("background-picker") })
  await page.keyboard.press("Escape")

  await page.reload()
  await expect(board(page)).toHaveAttribute("data-board-theme", "blue-mat")
  await page.waitForTimeout(500)
  await page.screenshot({ path: shotPath("background-blue-mat") })

  // Panning sideways moves the numbers on top, not the ones on the left.
  const before = {
    top: await pixels(page, "top"),
    left: await pixels(page, "left"),
  }
  await page.mouse.move(600, 400)
  await page.mouse.wheel(25, 0)
  await expect.poll(() => pixels(page, "top")).not.toBe(before.top)
  expect(await pixels(page, "left")).toBe(before.left)

  await page.getByRole("button", { name: "Zoom out" }).click()
  await page.getByRole("button", { name: "Zoom out" }).click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: shotPath("background-blue-mat-far") })
})

for (const theme of ["blue-mat", "blackboard", "soccer-field"]) {
  test(`${theme}: folders and selected cards show @desktop`, async ({
    page,
  }) => {
    await page.addInitScript(
      ([key, id]) => localStorage.setItem(key, id),
      [BOARD_THEME_KEY, theme]
    )
    await openBoard(page)
    await page.waitForTimeout(500)
    await page.screenshot({ path: shotPath(`background-${theme}-home`) })
    await openBoard(page, "/folder/folder-vibe-coding")
    await page.locator("[data-board-item]").first().click()
    await expect(
      page.locator('[data-board-item][aria-pressed="true"]')
    ).toHaveCount(1)
    await page.screenshot({ path: shotPath(`background-${theme}-folder`) })
  })
}

test("long ruler numbers are not cut off @desktop", async ({ page }) => {
  await page.addInitScript(
    ([key, cameras]) => {
      localStorage.setItem(key, "blue-mat")
      localStorage.setItem(cameras, '[["home",{"x":0,"y":0,"zoom":4}]]')
    },
    [BOARD_THEME_KEY, BOARD_CAMERAS_KEY]
  )
  await openBoard(page)
  // Far up the board, where numbers are like "-232.5".
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, -24_000)
  await page.waitForTimeout(300)
  /** Whether a number touches the inner edge of the strip. */
  const cut = (side: "left" | "right") =>
    page
      .locator(`canvas[data-ruler="${side}"]`)
      .evaluate((canvas: HTMLCanvasElement, edge) => {
        const x = edge === "left" ? canvas.width - 1 : 0
        const { data } = canvas
          .getContext("2d")!
          .getImageData(x, 0, 1, canvas.height)
        return data.some((value) => value > 0)
      }, side)
  expect(await cut("left")).toBe(false)
  expect(await cut("right")).toBe(false)
  await page.screenshot({ path: shotPath("background-long-numbers") })
})

test("the field's lines stay put under the cards @desktop", async ({
  page,
}) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, "soccer-field"),
    BOARD_THEME_KEY
  )
  await openBoard(page)
  const card = page.locator("[data-board-item]").first()
  const lines = page.locator(".markx-pitch svg")
  /** Where the card is on the field, as a share of the field's size. */
  const spot = async () => {
    const [a, b] = [await card.boundingBox(), await lines.boundingBox()]
    return {
      x: (a!.x - b!.x) / b!.width,
      y: (a!.y - b!.y) / b!.height,
    }
  }
  const before = await spot()
  await page.mouse.move(600, 400)
  await page.mouse.wheel(130, 70)
  await page.getByRole("button", { name: "Zoom out" }).click()
  await page.getByRole("button", { name: "Zoom out" }).click()
  await page.waitForTimeout(500)
  const after = await spot()
  expect(after.x).toBeCloseTo(before.x, 2)
  expect(after.y).toBeCloseTo(before.y, 2)
  await page.screenshot({ path: shotPath("background-soccer-field-far") })
})

test("the background can be changed on a phone @phone", async ({ page }) => {
  await openBoard(page)
  await page.getByRole("button", { name: "More" }).tap()
  await page.getByRole("radio", { name: "Blue mat" }).check()
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath("background-phone-menu") })
  await page.keyboard.press("Escape")
  await expect(board(page)).toHaveAttribute("data-board-theme", "blue-mat")
  await page.waitForTimeout(400)
  await page.screenshot({ path: shotPath("background-phone") })
})
