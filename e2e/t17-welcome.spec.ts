import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import { openBoard, openFolderByClick, shotPath } from "./helpers"

/** First-visit welcome dialog. Every other spec starts with it dismissed. */

test.use({ storageState: { cookies: [], origins: [] } })

const welcome = (page: Page) =>
  page.getByRole("dialog", { name: /spatial bookmark board/ })
const start = (page: Page) =>
  welcome(page).getByRole("button", { name: "Start exploring" })

test("greets a first visit and fits the screen @desktop @phone @webkit", async ({
  page,
}, info) => {
  await openBoard(page)
  await expect(welcome(page)).toBeVisible()
  await expect(start(page)).toBeInViewport({ ratio: 1 })
  await expect(
    welcome(page).getByRole("link", { name: "GitHub" })
  ).toHaveAttribute("href", "https://github.com/julianromli/markx")
  await expect(
    welcome(page).getByRole("link", { name: "Download Chrome extension" })
  ).toHaveAttribute(
    "href",
    "https://chromewebstore.google.com/detail/markx/fgbgbjhjeplbjnhlphippmmpcoalhddj"
  )
  // The content area scrolls only when the dialog is taller than the screen.
  const hidden = await welcome(page)
    .locator(".overflow-y-auto")
    .evaluate((el) => el.scrollHeight - el.clientHeight)
  expect(hidden).toBe(0)
  await page.screenshot({ path: shotPath(`welcome-${info.project.name}`) })
})

test("greets a first visit that starts in a folder @desktop", async ({
  page,
}) => {
  await openBoard(page, "/folder/folder-vibe-coding")
  await expect(welcome(page)).toBeVisible()
})

test("closing without the checkbox lasts for this visit only @desktop", async ({
  page,
}) => {
  await openBoard(page)
  await start(page).click()
  await expect(welcome(page)).toBeHidden()
  await openFolderByClick(page, "Vibe Coding")
  await expect(welcome(page)).toBeHidden()

  await openBoard(page)
  await expect(welcome(page)).toBeVisible()
})

for (const how of ["button", "Escape"] as const) {
  test(`"Don't show again" is remembered when closed with ${how} @desktop`, async ({
    page,
  }) => {
    await openBoard(page)
    await welcome(page).getByText("Don’t show again").click()
    if (how === "button") await start(page).click()
    else await page.keyboard.press("Escape")
    await expect(welcome(page)).toBeHidden()

    await openBoard(page)
    await expect(welcome(page)).toBeHidden()
  })
}

test("the MCP link opens the setup page @desktop", async ({ page }) => {
  await openBoard(page)
  await welcome(page).getByRole("link", { name: "Set up MCP" }).click()
  await expect(page).toHaveURL(/\/connect$/)
  await expect(welcome(page)).toBeHidden()
  await expect(
    page.getByRole("heading", { name: "Connect AI apps" })
  ).toBeVisible()
})
