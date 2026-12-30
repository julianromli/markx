import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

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

test("cards can be selected on the mat @desktop", async ({ page }) => {
  await page.addInitScript((key) => {
    localStorage.setItem(key, "blue-mat")
  }, BOARD_THEME_KEY)
  await openBoard(page, "/folder/folder-vibe-coding")
  await page.locator("aside").getByRole("button", { name: "Note" }).click()
  await page.keyboard.press("Escape")
  await page.locator("[data-board-item]").first().click()
  await expect(
    page.locator('[data-board-item][aria-pressed="true"]')
  ).toHaveCount(1)
  await page.screenshot({ path: shotPath("background-blue-mat-folder") })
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
