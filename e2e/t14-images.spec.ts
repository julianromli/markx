import { expect, test } from "@playwright/test"
import type { Locator, Page } from "@playwright/test"

import { cdp, centerOf, doubleTap, openBoard, touch } from "./helpers"
import type { Point } from "./helpers"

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
    .locator('input[accept="image/*"]')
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

/** Rendered width of the original relative to its width at rest. */
async function openViewer(page: Page): Promise<{
  viewer: Locator
  original: Locator
  scale: () => Promise<number>
}> {
  const viewer = page.getByRole("dialog", { name: "Image" })
  const original = viewer.locator("img[data-original]")
  await expect(original).toBeVisible()
  // The fade in, and Ramka's zoom engine, which loads on first use.
  await page.waitForTimeout(600)
  const rest = (await original.boundingBox())!.width
  return {
    viewer,
    original,
    scale: async () => (await original.boundingBox())!.width / rest,
  }
}

/** Two fingers, `from` to `to` px apart, moving with their midpoint. */
async function pinch(
  page: Page,
  {
    from,
    to,
    at,
    moveBy = { x: 0, y: 0 },
  }: {
    from: number
    to: number
    at: Point
    moveBy?: Point
  }
): Promise<void> {
  const session = await cdp(page)
  const fingers = (t: number): Point[] => {
    const half = (from + (to - from) * t) / 2
    const x = at.x + moveBy.x * t
    const y = at.y + moveBy.y * t
    return [
      { x: x - half, y },
      { x: x + half, y },
    ]
  }
  await touch(session, "touchStart", fingers(0))
  for (let step = 1; step <= 16; step += 1) {
    await touch(session, "touchMove", fingers(step / 16))
    await page.waitForTimeout(16)
  }
  await touch(session, "touchEnd", [])
  await page.waitForTimeout(600)
}

test("double-tap opens the viewer at rest and it stays open @phone @tablet", async ({
  page,
}) => {
  const { card } = await addImage(page)
  await doubleTap(page, await centerOf(card))
  const { viewer, scale } = await openViewer(page)
  expect(await scale()).toBeCloseTo(1, 1)
  await viewer.getByRole("button", { name: "Close" }).tap()
  await expect(viewer).toHaveCount(0)
})

test("pinch zooms around the fingers and springs back past the limits @phone @tablet", async ({
  page,
}) => {
  const { card } = await addImage(page)
  await doubleTap(page, await centerOf(card))
  const { viewer, original, scale } = await openViewer(page)

  // The image point under the fingers must stay under them.
  const box = (await original.boundingBox())!
  const at = { x: box.x + box.width * 0.35, y: box.y + box.height * 0.4 }
  await pinch(page, { from: 80, to: 200, at })
  const zoomed = await scale()
  expect(zoomed).toBeGreaterThan(1.8)
  const after = (await original.boundingBox())!
  expect((at.x - after.x) / after.width).toBeCloseTo(0.35, 1)

  // One finger pans; the board behind and the page never move or zoom.
  const session = await cdp(page)
  await touch(session, "touchStart", [at])
  for (let step = 1; step <= 10; step += 1) {
    await touch(session, "touchMove", [{ x: at.x - step * 6, y: at.y }])
    await page.waitForTimeout(16)
  }
  await touch(session, "touchEnd", [])
  await page.waitForTimeout(700)
  expect((await original.boundingBox())!.x).toBeLessThan(after.x - 20)
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1)

  // Pinching in too far settles at rest, not smaller, and does not close.
  await pinch(page, { from: 240, to: 40, at })
  expect(await scale()).toBeCloseTo(1, 1)
  await expect(viewer).toBeVisible()
})

test("double-tap zooms in and out; a pull down closes @phone", async ({
  page,
}) => {
  const { card } = await addImage(page)
  await doubleTap(page, await centerOf(card))
  const { viewer, original, scale } = await openViewer(page)
  const center = await centerOf(original)

  await doubleTap(page, center)
  await page.waitForTimeout(600)
  expect(await scale()).toBeCloseTo(2.5, 1)
  await doubleTap(page, center)
  await page.waitForTimeout(600)
  expect(await scale()).toBeCloseTo(1, 1)

  const session = await cdp(page)
  await touch(session, "touchStart", [center])
  for (let step = 1; step <= 14; step += 1) {
    await touch(session, "touchMove", [
      { x: center.x, y: center.y + step * 18 },
    ])
    await page.waitForTimeout(16)
  }
  await touch(session, "touchEnd", [])
  await expect(viewer).toHaveCount(0)
})

test("mouse, wheel, keys, and buttons zoom; a click outside closes @desktop", async ({
  page,
}) => {
  const { card } = await addImage(page)
  await card.dblclick()
  const { viewer, original, scale } = await openViewer(page)
  expect(await scale()).toBeCloseTo(1, 1)
  const settle = () => page.waitForTimeout(500)

  // Trackpad pinch and Ctrl + wheel arrive as the same event.
  const center = await centerOf(original)
  await page.mouse.move(center.x, center.y)
  await page.keyboard.down("Control")
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, -20)
  await page.keyboard.up("Control")
  await settle()
  expect(await scale()).toBeGreaterThan(1.3)
  await page.keyboard.press("0")
  await settle()
  expect(await scale()).toBeCloseTo(1, 1)

  await page.mouse.dblclick(center.x, center.y)
  await settle()
  expect(await scale()).toBeGreaterThan(1.8)
  const before = (await original.boundingBox())!.x
  await page.mouse.down()
  await page.mouse.move(center.x - 120, center.y, { steps: 8 })
  await page.mouse.up()
  await settle()
  expect((await original.boundingBox())!.x).toBeLessThan(before - 60)
  await expect(viewer).toBeVisible()

  await viewer.getByRole("button", { name: "Zoom out" }).click()
  await settle()
  expect(await scale()).toBeCloseTo(1, 1)
  await viewer.getByRole("button", { name: "Zoom in" }).click()
  await settle()
  expect(await scale()).toBeGreaterThan(1.8)
  await page.keyboard.press("0")
  await settle()

  await page.mouse.click(20, 400)
  await expect(viewer).toHaveCount(0)
})
