import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import {
  boardItem,
  centerOf,
  doubleTap,
  openBoard,
  openFolderByTap,
} from "./helpers"

const tooltip = (page: Page) => page.locator('[data-slot="tooltip-content"]')

test("a tap shows the bookmark URL, and it fades in and out @phone @tablet", async ({
  page,
}) => {
  await openBoard(page)
  await openFolderByTap(page, "Vibe Coding")
  const card = boardItem(page, "Cursor")
  const at = await centerOf(card)

  // Record the opacity of every frame the tooltip is on screen.
  await page.evaluate(() => {
    const frames: number[] = []
    Object.assign(window, { tooltipFrames: frames })
    const sample = () => {
      const el = document.querySelector('[data-slot="tooltip-content"]')
      if (el) frames.push(Number(getComputedStyle(el).opacity))
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  const takeFrames = () =>
    page.evaluate(() =>
      (window as unknown as { tooltipFrames: number[] }).tooltipFrames.splice(0)
    )

  await page.touchscreen.tap(at.x, at.y)
  await expect(tooltip(page)).toContainText("cursor.com")
  // The click after the tap, and the wait, must not close it.
  await page.waitForTimeout(700)
  await expect(tooltip(page)).toBeVisible()
  const entering = await takeFrames()
  expect(entering[0]).toBeLessThan(0.3)
  expect(entering.filter((o) => o > 0.05 && o < 0.95).length).toBeGreaterThan(2)
  expect(entering.at(-1)).toBe(1)

  // A tap on the empty canvas puts it away.
  const blank = await page.evaluate(() => {
    const board = document.querySelector('[aria-label="Board"]')!
    const box = board.getBoundingClientRect()
    for (let y = box.bottom - 160; y > box.top; y -= 20) {
      for (let x = box.left + 20; x < box.right; x += 20) {
        if (document.elementFromPoint(x, y)?.closest("[data-board-item]")) {
          continue
        }
        if (board.contains(document.elementFromPoint(x, y))) return { x, y }
      }
    }
    throw new Error("no empty canvas on screen")
  })
  await page.touchscreen.tap(blank.x, blank.y)
  await expect(tooltip(page)).toHaveCount(0)
  const leaving = await takeFrames()
  expect(leaving.filter((o) => o > 0.05 && o < 0.95).length).toBeGreaterThan(2)
})

test("a double tap opens the bookmark from touchend @phone @tablet", async ({
  page,
}) => {
  await openBoard(page)
  await openFolderByTap(page, "Vibe Coding")
  await page.evaluate(() => {
    const opened: unknown[] = []
    Object.assign(window, { opened })
    window.open = (url) => {
      // iOS Safari blocks a new tab that a touch asks for before it ends.
      opened.push([String(url), window.event?.type])
      return null
    }
  })
  await doubleTap(page, await centerOf(boardItem(page, "Cursor")))
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { opened: unknown[] }).opened)
    )
    .toEqual([[expect.stringContaining("cursor.com"), "touchend"]])
  // The link is open; its URL should not wait over the board.
  await expect(tooltip(page)).toHaveCount(0)
})
