import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import { centerOf, doubleTap, longPress } from "./helpers"

const FOLDER = "large"
const COLUMNS = 10

/** 150 notes, which a phone opens zoomed out, so cards start simple. */
async function openFarBoard(page: Page) {
  const notes = Array.from({ length: 150 }, (_, i) => ({
    id: `n${i}`,
    folderId: FOLDER,
    content: `<p>Card ${i}</p>`,
    color: "yellow",
    font: "sans",
    fontSize: "m",
    x: (i % COLUMNS) * 340,
    y: Math.floor(i / COLUMNS) * 340,
    z: i + 1,
  }))
  const state = {
    hasOnboarded: true,
    zCounter: 151,
    folders: [{ id: FOLDER, name: "Large", x: 0, y: 0, z: 1 }],
    bookmarks: [],
    notes,
    images: [],
  }
  await page.addInitScript((json) => {
    if (sessionStorage.getItem("seeded")) return
    sessionStorage.setItem("seeded", "1")
    localStorage.setItem("markx:guest-state-backup", json)
  }, JSON.stringify(state))
  await page.goto(`/folder/${FOLDER}`)
  const card = page.locator('[data-board-item="n75"]')
  await expect(card).toContainText("Card 75")
  await page.waitForTimeout(400)
  // `.group` is the full note card; touch hides the handle on both kinds.
  await expect(card.locator(".group")).toHaveCount(0)
  return card
}

test("a long press on a simple card keeps its menu open after the lift @phone", async ({
  page,
}) => {
  const card = await openFarBoard(page)
  await longPress(page, await centerOf(card), 800)
  await page.waitForTimeout(500)
  await expect(page.getByRole("menu")).toBeVisible()
})

test("a double tap on a simple note opens its editor @phone", async ({
  page,
}) => {
  const card = await openFarBoard(page)
  await doubleTap(page, await centerOf(card))
  await expect(card.locator(".ProseMirror")).toBeVisible()
})
