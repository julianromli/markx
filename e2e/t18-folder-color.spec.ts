import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

import {
  boardItem,
  centerOf,
  openBoard,
  openFolderByClick,
  shotPath,
} from "./helpers"

const folderImage = (page: Page, name: string) =>
  boardItem(page, name).locator("img")

test("a new folder gets the picked color and keeps it after a reload @desktop", async ({
  page,
}) => {
  await openBoard(page)
  await page.mouse.click(160, 90, { button: "right" })
  await page.getByRole("menuitem", { name: "New folder" }).click()
  const dialog = page.getByRole("dialog", { name: "New folder" })
  await expect(dialog.getByRole("radio", { name: "blue" })).toBeChecked()
  await dialog.getByLabel("Name").fill("Lemons")
  await dialog.getByRole("radio", { name: "yellow" }).check()
  await page.waitForTimeout(300)
  await page.screenshot({ path: shotPath("folder-color-new") })
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(folderImage(page, "Lemons")).toHaveAttribute("src", /yellow/)

  await page.waitForTimeout(600)
  await page.reload()
  await expect(folderImage(page, "Lemons")).toHaveAttribute("src", /yellow/)
})

test("editing a folder changes its color, on Home and in the header @desktop", async ({
  page,
}) => {
  await openBoard(page)
  await expect(folderImage(page, "Vibe Coding")).toHaveAttribute("src", /blue/)
  await boardItem(page, "Vibe Coding").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Edit folder" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit folder" })
  // From the checked radio, the arrow keys move through the colors.
  await dialog.getByRole("radio", { name: "blue" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(dialog.getByRole("radio", { name: "green" })).toBeChecked()
  await page.keyboard.press("Enter")
  await expect(dialog).toHaveCount(0)
  await expect(folderImage(page, "Vibe Coding")).toHaveAttribute("src", /green/)

  await openFolderByClick(page, "Vibe Coding")
  await expect(page.locator('header img[src*="green"]')).toBeVisible()
})

test("phones edit a folder's color from the selection bar @phone", async ({
  page,
}) => {
  await openBoard(page)
  const at = await centerOf(boardItem(page, "Vibe Coding"))
  await page.touchscreen.tap(at.x, at.y)
  await page.getByRole("button", { name: "Edit folder" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit folder" })
  await dialog.getByRole("radio", { name: "pink" }).tap()
  await page.waitForTimeout(300)
  await page.screenshot({
    path: shotPath(`folder-color-${test.info().project.name}`),
  })
  await dialog.getByRole("button", { name: "Save" }).tap()
  await expect(folderImage(page, "Vibe Coding")).toHaveAttribute("src", /pink/)
})
