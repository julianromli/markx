import { expect, test } from "@playwright/test"
import type { Locator, Page } from "@playwright/test"

import { centerOf, doubleTap, openBoard } from "./helpers"

const WIDTH = 2400
const HEIGHT = 1500

/** Noise compresses badly as PNG, like the photos in a real screenshot. */
async function makePng(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([width, height]) => {
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")!
      const pixels = ctx.createImageData(width, height)
      for (let i = 0; i < pixels.data.length; i += 4) {
        const shade = 120 + Math.random() * 40
        pixels.data.set([shade, shade * 0.8, 200, 255], i)
      }
      ctx.putImageData(pixels, 0, 0)
      return canvas.toDataURL("image/png").split(",")[1]
    },
    [WIDTH, HEIGHT] as const
  )
  return Buffer.from(base64, "base64")
}

async function addImage(page: Page): Promise<{ card: Locator; png: Buffer }> {
  await openBoard(page)
  const png = await makePng(page)
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "ref.png", mimeType: "image/png", buffer: png })
  const card = page.locator('[data-board-item][aria-label="Image"]')
  await card.locator("img").waitFor()
  return { card, png }
}

const naturalSize = (img: Locator) =>
  img.evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    return [el.naturalWidth, el.naturalHeight]
  })

test("board renders a compressed preview in the original ratio @desktop", async ({
  page,
}) => {
  const { card, png } = await addImage(page)
  const img = card.locator("img")
  expect(await naturalSize(img)).toEqual([960, 600])
  const previewBytes = await img.evaluate(async (el: HTMLImageElement) =>
    (await fetch(el.src)).blob().then((b) => b.size)
  )
  expect(previewBytes).toBeLessThan(png.length / 2)

  const box = (await card.boundingBox())!
  expect(box.width / box.height).toBeCloseTo(WIDTH / HEIGHT, 1)

  // Survives a reload from IndexedDB, still as the preview.
  await page.waitForTimeout(800)
  await page.reload()
  expect(await naturalSize(card.locator("img"))).toEqual([960, 600])
})

test("double-click opens the original; copy and download keep it @desktop", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  const { card, png } = await addImage(page)
  await card.dblclick()
  const viewer = page.getByRole("dialog")
  expect(await naturalSize(viewer.locator("img[data-original]"))).toEqual([
    WIDTH,
    HEIGHT,
  ])

  const downloading = page.waitForEvent("download")
  await viewer.getByRole("button", { name: "Download" }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^markx-.+\.png$/)
  const chunks: Buffer[] = []
  for await (const chunk of await download.createReadStream()) {
    chunks.push(chunk as Buffer)
  }
  expect(Buffer.concat(chunks).equals(png)).toBe(true)

  await viewer.getByRole("button", { name: "Copy" }).click()
  await expect(page.getByText("Image copied")).toBeVisible()
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    const bitmap = await createImageBitmap(await item.getType("image/png"))
    return [bitmap.width, bitmap.height]
  })
  expect(copied).toEqual([WIDTH, HEIGHT])

  await page.keyboard.press("Escape")
  await expect(viewer).toHaveCount(0)
  await expect(card).toBeFocused()
})

test("right-click offers view, copy, and download @desktop", async ({
  page,
}) => {
  const { card } = await addImage(page)
  await card.click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: "Copy image" })).toBeVisible()
  await expect(
    page.getByRole("menuitem", { name: "Download image" })
  ).toBeVisible()
  await page.getByRole("menuitem", { name: "View image" }).click()
  await expect(
    page.getByRole("dialog").locator("img[data-original]")
  ).toBeVisible()
})

test("double-tap opens the viewer and it stays open @phone", async ({
  page,
}) => {
  const { card } = await addImage(page)
  await doubleTap(page, await centerOf(card))
  const viewer = page.getByRole("dialog")
  await expect(viewer.locator("img[data-original]")).toBeVisible()
  await page.waitForTimeout(500)
  await expect(
    viewer.getByRole("button", { name: "View actual size" })
  ).toBeVisible()
  await viewer.getByRole("button", { name: "Close" }).tap()
  await expect(viewer).toHaveCount(0)
})
