import { expect, test } from "@playwright/test"
import type { Locator, Page } from "@playwright/test"

import { centerOf, doubleTap, openBoard } from "./helpers"

const FIXTURES = "e2e/fixtures"
const CLIP = `${FIXTURES}/clip.webm`
const GIF = `${FIXTURES}/moving.gif`

async function addFile(page: Page, file: string): Promise<Locator> {
  await openBoard(page)
  await page.getByTestId("video-input").setInputFiles(file)
  const card = page.locator("[data-video-card]")
  await card.locator("img").waitFor()
  return card
}

const clipAssets = (page: Page) =>
  page.evaluate(async () => {
    const state = Object.values(localStorage).join("")
    const databases = await indexedDB.databases()
    const dumps = await Promise.all(
      databases.map(
        ({ name }) =>
          new Promise<string>((resolve) => {
            const open = indexedDB.open(name!)
            open.onsuccess = () => {
              const stores = [...open.result.objectStoreNames]
              if (stores.length === 0) return resolve("")
              const tx = open.result.transaction(stores)
              const parts: string[] = []
              for (const store of stores) {
                const all = tx.objectStore(store).getAll()
                all.onsuccess = () => parts.push(JSON.stringify(all.result))
              }
              tx.oncomplete = () => {
                open.result.close()
                resolve(parts.join(""))
              }
            }
          })
      )
    )
    return /"clipId":"/.test(state + dumps.join(""))
  })

const video = (card: Locator) =>
  card.locator("video").evaluate((el: HTMLVideoElement) => ({
    time: el.currentTime,
    paused: el.paused,
    loop: el.loop,
    muted: el.muted,
    width: el.videoWidth,
  }))

const paused = (card: Locator) => async () => (await video(card)).paused

test("a video plays on hover, pauses on leave, and resumes there @desktop", async ({
  page,
}) => {
  const scripts: string[] = []
  page.on("request", (request) => scripts.push(request.url()))
  // A board without videos loads no player.
  await openBoard(page)
  await page.waitForTimeout(1500)
  const loadedPlayer = () =>
    scripts.some((url) => /board-player|lazy-video/.test(url))
  expect(loadedPlayer()).toBe(false)
  const card = await addFile(page, CLIP)
  // With one it is ready before the first hover, but nothing plays.
  await expect.poll(loadedPlayer).toBe(true)
  await expect(card.locator("video")).toHaveCount(0)
  // The board's own copy, smaller than the 1280 px original.
  await expect.poll(() => clipAssets(page), { timeout: 20_000 }).toBe(true)

  const { x, y } = await centerOf(card)
  await page.mouse.move(x, y)
  await card.locator("video").waitFor()
  await expect.poll(paused(card)).toBe(false)
  expect(await video(card)).toMatchObject({
    loop: true,
    muted: true,
    width: 960,
  })
  await page.waitForTimeout(500)

  await page.mouse.move(5, 400)
  await expect.poll(paused(card)).toBe(true)
  const left = (await video(card)).time
  expect(left).toBeGreaterThan(0.2)
  await page.waitForTimeout(400)
  expect((await video(card)).time).toBe(left)

  await page.mouse.move(x, y)
  await expect.poll(paused(card)).toBe(false)
  const back = (await video(card)).time
  expect(back).toBeGreaterThanOrEqual(left)

  // Two seconds long, so it is still playing only if it loops.
  await page.waitForTimeout(2500)
  expect((await video(card)).paused).toBe(false)
})

test("a GIF rests as a still and moves on hover @desktop", async ({ page }) => {
  const card = await addFile(page, GIF)
  await expect.poll(() => clipAssets(page), { timeout: 20_000 }).toBe(true)
  await expect(card.locator("video")).toHaveCount(0)
  const { x, y } = await centerOf(card)
  await page.mouse.move(x, y)
  await card.locator("video").waitFor()
  await expect.poll(async () => (await video(card)).time).toBeGreaterThan(0.1)
  await page.mouse.move(5, 400)
  await expect.poll(paused(card)).toBe(true)
})

test("a GIF without a clip moves on the hover that makes it @desktop", async ({
  page,
}) => {
  // Delays the clip, like a GIF from before clips existed.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (this: Worker, message: unknown) {
      setTimeout(() => send.call(this, message), 2500)
    }
  })
  const card = await addFile(page, GIF)
  const { x, y } = await centerOf(card)
  await page.mouse.move(x, y)
  await page.waitForTimeout(500)
  // Nothing to play yet. The same hover starts the clip once it exists.
  expect(await clipAssets(page)).toBe(false)
  await expect(card.locator("video")).toHaveCount(0)
  await card.locator("video").waitFor({ timeout: 15_000 })
  await expect.poll(async () => (await video(card)).time).toBeGreaterThan(0.1)
})

test("double-click plays the original in the viewer @desktop", async ({
  page,
}) => {
  const card = await addFile(page, CLIP)
  await expect.poll(() => clipAssets(page), { timeout: 20_000 }).toBe(true)
  await card.dblclick()
  const viewer = page.getByRole("dialog")
  await viewer.locator("video").waitFor()
  await expect.poll(async () => (await video(viewer)).width).toBe(1280)

  const download = page.waitForEvent("download")
  await viewer.getByRole("button", { name: "Download" }).click()
  expect((await download).suggestedFilename()).toMatch(/\.webm$/)

  await page.keyboard.press("Escape")
  await expect(viewer).toHaveCount(0)
  await expect(page.locator("video:not([data-video-card] video)")).toHaveCount(
    0
  )
})

test("a video link goes on the board, other links are refused @desktop", async ({
  page,
}) => {
  await openBoard(page)
  await page.locator("aside").getByRole("button", { name: "Video" }).click()
  const url = page.getByLabel("Or paste a video URL")
  const submit = page.getByRole("button", { name: "Add video" })
  await url.fill("https://example.com/page")
  await submit.click()
  await expect(page.getByRole("alert")).toContainText("YouTube")
  await url.fill("youtu.be/aqz-KE-bpKQ")
  await submit.click()
  await expect(page.locator("[data-video-card]")).toContainText("YouTube")
})

test("a tap plays the video, a double tap opens it @phone", async ({
  page,
}) => {
  const card = await addFile(page, CLIP)
  await expect.poll(() => clipAssets(page), { timeout: 20_000 }).toBe(true)
  await expect(card.locator("video")).toHaveCount(0)
  const at = await centerOf(card)
  await page.touchscreen.tap(at.x, at.y)
  await card.locator("video").waitFor()
  await expect.poll(paused(card)).toBe(false)

  // Tapping the empty board ends the selection and pauses it.
  const board = (await page.getByLabel("Board", { exact: true }).boundingBox())!
  await page.touchscreen.tap(board.x + 8, board.y + board.height / 2)
  await expect.poll(paused(card)).toBe(true)

  await page.waitForTimeout(500)
  await doubleTap(page, at)
  const viewer = page.getByRole("dialog")
  await viewer.locator("video").waitFor()
  await expect.poll(async () => (await video(viewer)).width).toBe(1280)
})

test("right-click adds an image or a video where it was clicked @desktop", async ({
  page,
}) => {
  await openBoard(page)
  const board = (await page.getByLabel("Board", { exact: true }).boundingBox())!
  const at = { x: board.x + 60, y: board.y + 60 }
  const openMenu = () => page.mouse.click(at.x, at.y, { button: "right" })
  const expectAtClick = async (card: Locator) => {
    const box = (await card.boundingBox())!
    expect(Math.abs(box.x - at.x)).toBeLessThan(6)
    expect(Math.abs(box.y - at.y)).toBeLessThan(6)
  }

  await openMenu()
  const picker = page.waitForEvent("filechooser")
  await page.getByRole("menuitem", { name: "Add image" }).click()
  await (await picker).setFiles(GIF)
  const gif = page.locator("[data-video-card]")
  await gif.waitFor()
  await expectAtClick(gif)
  // Shortcuts are off while the menu is still closing.
  await expect(page.getByRole("menu")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+z")
  await expect(gif).toHaveCount(0)

  await openMenu()
  await page.getByRole("menuitem", { name: "Add video" }).click()
  await page.getByLabel("Or paste a video URL").fill("youtu.be/aqz-KE-bpKQ")
  await page.getByRole("button", { name: "Add video" }).click()
  await gif.waitFor()
  await expectAtClick(gif)
})

/** Turns the stored videos into ones an AI app added: a file and no more. */
const dropStills = (page: Page) =>
  page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      await new Promise<void>((resolve) => {
        const open = indexedDB.open(name!)
        open.onsuccess = () => {
          const stores = [...open.result.objectStoreNames]
          if (stores.length === 0) return resolve()
          const tx = open.result.transaction(stores, "readwrite")
          for (const store of stores) {
            const cursors = tx.objectStore(store).openCursor()
            cursors.onsuccess = () => {
              const cursor = cursors.result
              if (!cursor) return
              const { value } = cursor
              const state = value?.images ? value : value?.state
              if (state?.images) {
                for (const image of state.images) {
                  delete image.thumbId
                  delete image.clipId
                }
                cursor.update(value)
              }
              cursor.continue()
            }
          }
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      })
    }
  })

test("a video without a still soon gets one @desktop", async ({ page }) => {
  const card = await addFile(page, CLIP)
  await expect.poll(() => clipAssets(page), { timeout: 20_000 }).toBe(true)
  await page.waitForTimeout(500)
  await page.goto("about:blank")
  await page.goto("/shared")
  await dropStills(page)
  await openBoard(page)
  await card.locator("img").waitFor({ timeout: 3000 })
  await expect(card.locator(".media-placeholder")).toHaveCount(0)
})

test("a slow video shimmers on hover until it plays @desktop", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = async function () {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return play.call(this)
    }
  })
  const card = await addFile(page, CLIP)
  const { x, y } = await centerOf(card)
  await page.mouse.move(x, y)
  const waiting = card.locator("[data-video-waiting]")
  await waiting.waitFor()
  await expect.poll(paused(card)).toBe(false)
  await expect(waiting).toHaveCount(0)
})

test("a linked file whose pixels are off limits shows its first frame @desktop", async ({
  page,
}) => {
  // A site without CORS headers. Playwright adds them to what it fulfills, so
  // turn away the requests that need them instead.
  await page.route("https://videos.test/**", (route) =>
    route.request().headers().origin
      ? route.abort()
      : route.fulfill({ path: CLIP, contentType: "video/webm" })
  )
  await openBoard(page)
  await page.locator("aside").getByRole("button", { name: "Video" }).click()
  await page
    .getByLabel("Or paste a video URL")
    .fill("https://videos.test/a.webm")
  await page.getByRole("button", { name: "Add video" }).click()
  const card = page.locator("[data-video-card]")
  await expect(card.locator("video")).toHaveCSS("opacity", "1")
  await expect(card.locator("img")).toHaveCount(0)
  expect(await video(card)).toMatchObject({ paused: true, width: 1280 })
})
