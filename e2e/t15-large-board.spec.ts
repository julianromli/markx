import { expect, test } from "@playwright/test"
import type { Page } from "@playwright/test"

const FOLDER = "large"
const COLUMNS = 20

/** 300 notes: enough for the board to mount only what is near the view. */
async function openLargeBoard(page: Page, inView = 0): Promise<void> {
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
  await expect(card(page, `n${inView}`)).toContainText(`Card ${inView}`)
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

test("the dot grid moves with the board @desktop", async ({ page }) => {
  await openLargeBoard(page)
  const grid = () =>
    page.locator(".markx-dot-grid").evaluate((el) => {
      const { x, y } = el.getBoundingClientRect()
      return { x, y }
    })
  const before = {
    grid: await grid(),
    card: (await card(page, "n0").boundingBox())!,
  }
  await page.mouse.move(600, 400)
  await page.mouse.wheel(5, 3)
  await page.waitForTimeout(100)
  const after = {
    grid: await grid(),
    card: (await card(page, "n0").boundingBox())!,
  }
  expect(after.card.x - before.card.x).toBeCloseTo(-5, 0)
  // Offsets wrap at one tile: 20 board units at the default 85% zoom.
  const wrap = (d: number) => ((d % 17) + 17) % 17
  expect(wrap(after.grid.x - before.grid.x)).toBeCloseTo(12, 0)
  expect(wrap(after.grid.y - before.grid.y)).toBeCloseTo(14, 0)
})

test("a wheel during the Fit animation takes over @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  const zoom = page.getByRole("button", { name: /^Zoom \d+%/ })
  await zoom.click()
  await page.getByRole("menuitemradio", { name: "200%" }).click()
  await expect(zoom).toHaveAccessibleName("Zoom 200%")
  await zoom.click()
  // Interrupt in the page: the animation is shorter than a test round trip.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const item = [
          ...document.querySelectorAll<HTMLElement>("[role=menuitem]"),
        ]
        item.find((el) => el.textContent === "Fit")!.click()
        setTimeout(() => {
          document.querySelector('[aria-label="Board"]')!.dispatchEvent(
            new WheelEvent("wheel", {
              deltaX: 1,
              bubbles: true,
              cancelable: true,
            })
          )
          resolve()
        }, 80)
      })
  )
  await page.waitForTimeout(500)
  const name = (await zoom.getAttribute("aria-label"))!
  const percent = Number(/\d+/.exec(name)![0])
  expect(percent).toBeLessThan(200)
  expect(percent).toBeGreaterThan(20)
})

test("far cards are simple until selected or zoomed into @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  const handle = (id: string) => card(page, id).locator(".cursor-se-resize")
  await expect(handle("n0")).toHaveCount(1)

  const zoom = page.getByRole("button", { name: /^Zoom \d+%/ })
  await zoom.click()
  await page.getByRole("menuitem", { name: "Fit" }).click()
  await expect(card(page, "n170")).toContainText("Card 170")
  await expect(handle("n170")).toHaveCount(0)
  // Already in full detail before zooming out: not swapped back.
  await expect(handle("n0")).toHaveCount(1)

  await page.waitForTimeout(400)
  await card(page, "n170").click()
  await expect(handle("n170")).toBeVisible()

  await expect(handle("n150")).toHaveCount(0)
  await card(page, "n150").focus()
  await zoom.click()
  await page.getByRole("menuitemradio", { name: "50%", exact: true }).click()
  await card(page, "n150").focus()
  await expect(handle("n150")).toHaveCount(1)
  await expect(card(page, "n150")).toContainText("Card 150")
})

test("a right click does not keep later selections simple @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  await page.getByRole("button", { name: /^Zoom \d+%/ }).click()
  await page.getByRole("menuitem", { name: "Fit" }).click()
  await expect(card(page, "n170")).toContainText("Card 170")
  await page.waitForTimeout(400)

  // The menu's backdrop takes the release, so the board never hears it.
  await card(page, "n170").hover()
  await page.mouse.down({ button: "right" })
  await expect(page.getByRole("menu")).toBeVisible()
  await page.mouse.up({ button: "right" })
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)

  await card(page, "n170").focus()
  await page.keyboard.press("ArrowRight")
  const next = card(page, "n171")
  await expect(next).toHaveAttribute("aria-pressed", "true")
  await expect(next.locator(".cursor-se-resize")).toBeVisible()
})

test("a trackpad pinch zooms as much as the fingers spread @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  const before = (await card(page, "n0").boundingBox())!
  await page.evaluate(async () => {
    const board = document.querySelector('[aria-label="Board"]')!
    for (let i = 0; i < 20; i += 1) {
      board.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: (-100 * Math.log(1.5)) / 20,
          ctrlKey: true,
          clientX: 300,
          clientY: 300,
          bubbles: true,
          cancelable: true,
        })
      )
      await new Promise((r) => requestAnimationFrame(r))
    }
  })
  await page.waitForTimeout(100)
  const after = (await card(page, "n0").boundingBox())!
  expect(after.width / before.width).toBeCloseTo(1.5, 1)
})

test("leaving a deep zoom does not freeze the tab @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  const pinch = (deltaY: number, frames: number) =>
    page.evaluate(
      async ([delta, count]) => {
        const board = document.querySelector('[aria-label="Board"]')!
        // Trackpads can report several steps between two frames.
        for (let i = 0; i < count; i += 1) {
          board.dispatchEvent(
            new WheelEvent("wheel", {
              deltaY: delta,
              ctrlKey: true,
              clientX: 300,
              clientY: 300,
              bubbles: true,
              cancelable: true,
            })
          )
          if (i % 4 === 3) await new Promise((r) => requestAnimationFrame(r))
        }
      },
      [deltaY, frames] as const
    )
  const zoom = page.getByRole("button", { name: /^Zoom \d+%/ })
  await pinch(-15, 40)
  await expect(zoom).toHaveAccessibleName("Zoom 6400%")
  await pinch(15, 60)
  await expect(zoom).toHaveAccessibleName("Zoom 2%")
  await expect(card(page, "n299")).toContainText("Card 299")
})

test("a long zoom within one frame still redraws the board @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  // `will-change` stretches the drawn pixels; a redraw needs a frame without.
  const hints = await page.evaluate(async () => {
    const board = document.querySelector('[aria-label="Board"]')!
    const layer = document.querySelector("[data-board-item]")!.parentElement!
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const seen: string[] = []
    for (const steps of [1, 10, 1]) {
      for (let i = 0; i < steps; i += 1) {
        board.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: 15,
            ctrlKey: true,
            clientX: 300,
            clientY: 300,
            bubbles: true,
            cancelable: true,
          })
        )
      }
      await frame()
      seen.push(layer.style.willChange)
    }
    return seen
  })
  expect(hints).toEqual(["transform", "", "transform"])
})

/**
 * Two Safari pinches of 1.25x each. Chromium has no gesture events, so this
 * checks the handling, not what Safari really sends.
 */
async function safariPinches(page: Page): Promise<{ canceled: boolean }> {
  return page.evaluate(async () => {
    const board = document.querySelector('[aria-label="Board"]')!
    const send = (type: string, scale: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.assign(event, { scale, clientX: 300, clientY: 300 })
      board.dispatchEvent(event)
      return event.defaultPrevented
    }
    let canceled = true
    for (let pinch = 0; pinch < 2; pinch += 1) {
      canceled = send("gesturestart", 1) && canceled
      for (const scale of [1.05, 1.1, 1.2, 1.25]) {
        canceled = send("gesturechange", scale) && canceled
        await new Promise((r) => requestAnimationFrame(r))
      }
      send("gestureend", 1.25)
    }
    await new Promise((r) => setTimeout(r, 100))
    return { canceled }
  })
}

test("a Safari trackpad pinch zooms around the pointer @desktop", async ({
  page,
}) => {
  await openLargeBoard(page)
  const before = (await card(page, "n0").boundingBox())!
  expect(await safariPinches(page)).toEqual({ canceled: true })
  const after = (await card(page, "n0").boundingBox())!
  const scale = 1.25 * 1.25
  expect(after.width / before.width).toBeCloseTo(scale, 1)
  // The point under the pointer (300, 300) stays put.
  expect(after.x).toBeCloseTo(300 - (300 - before.x) * scale, 0)
  expect(after.y).toBeCloseTo(300 - (300 - before.y) * scale, 0)
})

test("gesture events do not zoom twice on a touch screen @phone @tablet", async ({
  page,
}) => {
  // Phones open on the middle of the board, tablets on its corner.
  const inView = page.viewportSize()!.width < 768 ? 150 : 0
  await openLargeBoard(page, inView)
  const item = card(page, `n${inView}`)
  const before = (await item.boundingBox())!
  expect(await safariPinches(page)).toEqual({ canceled: true })
  expect((await item.boundingBox())!.width).toBe(before.width)
})
