import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

const FOLDER = "large"
const COLUMNS = 20

/** 300 notes: enough for the board to mount only what is near the view. */
async function openLargeBoard(page: Page): Promise<void> {
  const notes = Array.from({ length: 300 }, (_, i) => ({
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
    zCounter: 301,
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
  await expect(card(page, "n0")).toContainText("Card 0")
}

const card = (page: Page, id: string) =>
  page.locator(`[data-board-item="${id}"]`)

test("a large board mounts cards as they come into view @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  await expect(page.locator("[data-board-item]")).toHaveCount(300)
  await expect(card(page, "n299")).toBeEmpty()

  await page.getByRole("button", { name: /^Zoom \d+%/ }).click()
  await page.getByRole("menuitem", { name: "Fit" }).click()
  await expect(card(page, "n299")).toContainText("Card 299")
})

test("focusing an off-screen card pans to it and clicks still land @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  await card(page, "n299").focus()
  await expect(card(page, "n299")).toBeInViewport()
  await expect(card(page, "n299")).toContainText("Card 299")
  await card(page, "n299").click()
  await expect(card(page, "n299")).toHaveAttribute("aria-pressed", "true")
})

test("a card clicked right after a pan takes keyboard focus @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  await page.mouse.move(600, 400)
  await page.mouse.wheel(20, 20)
  const box = (await card(page, "n1").boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(card(page, "n1")).toBeFocused()
})

test("a deleted card stays painted until its exit animation @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  await card(page, "n1").click()
  await page.evaluate(() => {
    const selector = '[data-board-item="n1"]'
    const layer = document.querySelector(selector)!.parentElement!
    const hidden: boolean[] = []
    Object.assign(window, { hidden })
    // The leaving card is a new element, so watch the layer it lives in.
    new MutationObserver(() => {
      const el = document.querySelector<HTMLElement>(selector)
      if (el) hidden.push(el.style.contentVisibility === "hidden")
    }).observe(layer, { attributes: true, childList: true, subtree: true })
  })
  await page.keyboard.press("Delete")
  await expect(card(page, "n1")).toHaveCount(0)
  const hidden = await page.evaluate(
    () => (window as unknown as { hidden: boolean[] }).hidden
  )
  expect(hidden.length).toBeGreaterThan(0)
  expect(hidden).not.toContain(true)
})
