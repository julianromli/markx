/**
 * Canvas performance benchmark. Drives real gestures against a running build
 * in guest mode and reports main-thread cost and frame pacing per gesture.
 *
 *   bun run build && bun run preview --port 4173
 *   node scripts/bench/canvas.mjs --url http://localhost:4173 --sizes 100,1000
 *   node scripts/bench/canvas.mjs --url http://localhost:4173 --items videos
 *
 * "busy" is main-thread milliseconds per frame (script + style + layout +
 * paint recording). It is what limits smoothness on a real machine; the frame
 * intervals also include rasterization, which headless Chromium does on the
 * CPU and a real GPU does much faster.
 */
import { chromium } from "@playwright/test"
import { writeFileSync } from "node:fs"

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split("--")
    .filter(Boolean)
    .map((pair) => pair.trim().split(" "))
)
const url = args.url ?? "http://localhost:4173"
const sizes = (args.sizes ?? "100,1000").split(",").map(Number)
const cpu = Number(args.cpu ?? 1)
const FRAMES = Number(args.frames ?? 60)
const FOLDER = "bench-folder"

function seed(count) {
  const columns = Math.ceil(Math.sqrt(count))
  const bookmarks = []
  const notes = []
  const images = []
  for (let i = 0; i < count; i += 1) {
    const x = (i % columns) * 520
    const y = Math.floor(i / columns) * 330
    const base = { id: `item-${i}`, folderId: FOLDER, x, y, z: i + 1 }
    if (i % 3 === 0) {
      notes.push({
        ...base,
        content: `<p>Note ${i}</p><p>Some <strong>rich</strong> text that wraps over a few lines.</p>`,
        color: ["yellow", "blue", "pink", "green"][i % 4],
        font: "sans",
        fontSize: "m",
      })
    } else if (args.items === "videos") {
      images.push({
        ...base,
        imageId: "",
        mime: "video/x-link",
        videoUrl: `${url}/bench-${i}.mp4`,
        posterUrl: `${url}/bench.svg?i=${i % 40}`,
        naturalWidth: 960,
        naturalHeight: 504,
      })
    } else {
      bookmarks.push({
        ...base,
        url: `https://example.com/${i}`,
        title: `Bookmark ${i}`,
        description: "A description that is long enough to be clamped.",
        faviconUrl: `${url}/bench.svg`,
        imageUrl: `${url}/bench.svg?i=${i % 40}`,
        enrichStatus: "done",
      })
    }
  }
  return {
    hasOnboarded: true,
    zCounter: count + 1,
    folders: [{ id: FOLDER, name: "Bench", x: 100, y: 100, z: 1 }],
    bookmarks,
    notes,
    images,
  }
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="504"><rect width="960" height="504" fill="#48c"/><circle cx="480" cy="252" r="160" fill="#fff"/></svg>`

/** Runs in the page: one input per animation frame. */
async function drive({ kind, frames }) {
  const board = document.querySelector('[role="group"][aria-label="Board"]')
  const box = board.getBoundingClientRect()
  const cx = box.left + box.width / 2
  const cy = box.top + box.height / 2
  const pointer = (type, x, y, extra = {}) => {
    const target = document.elementFromPoint(x, y) ?? board
    ;(board.contains(target) ? target : board).dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
        ...extra,
      })
    )
  }
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r))
  let start = { x: cx, y: cy }
  if (kind === "drag" || kind === "dragAll") {
    const hits = [...document.querySelectorAll("[data-board-item]")].map(
      (el) => ({ el, r: el.getBoundingClientRect() })
    )
    const hit = hits.find(
      ({ r }) =>
        r.width > 0 &&
        r.left > box.left + 40 &&
        r.top > box.top + 40 &&
        r.right < box.right &&
        r.bottom < box.bottom
    )
    start = { x: hit.r.left + hit.r.width / 3, y: hit.r.top + hit.r.height / 3 }
  }
  if (kind === "marquee") start = { x: box.left + 3, y: box.top + 3 }
  if (kind !== "pan" && kind !== "zoom")
    pointer("pointerdown", start.x, start.y)
  await nextFrame()
  const intervals = []
  let previous = await nextFrame()
  for (let i = 1; i <= frames; i += 1) {
    if (kind === "pan") {
      board.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: cx,
          clientY: cy,
          deltaX: 18,
          deltaY: 12,
        })
      )
    } else if (kind === "zoom") {
      board.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          clientX: cx,
          clientY: cy,
          deltaY: i <= frames / 2 ? 3 : -3,
        })
      )
    } else {
      const reach =
        kind === "marquee"
          ? [(box.width - 20) / frames, (box.height - 20) / frames]
          : [4, 2]
      // Real mice report several moves per frame.
      for (const part of [0.33, 0.66, 1])
        pointer(
          "pointermove",
          start.x + reach[0] * (i - 1 + part),
          start.y + reach[1] * (i - 1 + part)
        )
    }
    const now = await nextFrame()
    intervals.push(now - previous)
    previous = now
  }
  if (kind !== "pan" && kind !== "zoom")
    pointer("pointerup", start.x + 4 * frames, start.y + 2 * frames)
  await nextFrame()
  return intervals
}

const metric = async (cdp) =>
  Object.fromEntries(
    (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
      m.name,
      m.value,
    ])
  )
const quantile = (list, q) =>
  [...list].sort((a, b) => a - b)[
    Math.min(list.length - 1, Math.floor(list.length * q))
  ]
const round = (n) => Math.round(n * 100) / 100

/** `--trace pan,panfit` prints where the main thread spends that gesture. */
async function startTrace(page) {
  await browser.startTracing(page, {
    categories: [
      "devtools.timeline",
      "disabled-by-default-devtools.timeline",
      "cc",
      "blink",
    ],
  })
  return async () => {
    const { traceEvents } = JSON.parse((await browser.stopTracing()).toString())
    const main = traceEvents.find(
      (e) => e.name === "thread_name" && e.args.name === "CrRendererMain"
    )
    const totals = new Map()
    for (const e of traceEvents) {
      if (e.ph !== "X" || e.pid !== main.pid || e.tid !== main.tid) continue
      totals.set(e.name, (totals.get(e.name) ?? 0) + e.dur / 1000)
    }
    console.table(
      [...totals]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([event, ms]) => ({ event, msPerFrame: round(ms / FRAMES) }))
    )
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
})
const results = []
for (const size of sizes) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  await context.route("**/bench.svg*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      headers: { "cache-control": "max-age=3600" },
      body: SVG,
    })
  )
  const page = await context.newPage()
  page.on("pageerror", (error) => console.error("page error:", error.message))
  // The app adopts this unload backup into IndexedDB on boot.
  await page.addInitScript(
    (state) => {
      if (sessionStorage.getItem("seeded")) return
      sessionStorage.setItem("seeded", "1")
      localStorage.setItem("markx:guest-state-backup", state)
      // Keep the welcome dialog from covering the board.
      localStorage.setItem("markx:welcome-hidden", "1")
    },
    JSON.stringify(seed(size))
  )
  const cdp = await context.newCDPSession(page)
  await cdp.send("Performance.enable")
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu })
  await page.goto(`${url}/folder/${FOLDER}`)
  await page.locator("[data-board-item]").first().waitFor({ timeout: 15_000 })
  await page.waitForTimeout(1200)
  const load = await metric(cdp)
  results.push({
    size,
    kind: "load",
    totalMs: round(load.TaskDuration * 1000),
    nodes: load.Nodes,
    heapMB: round(load.JSHeapUsedSize / 1e6),
  })

  const setZoom = async (label) => {
    await page.getByRole("button", { name: /^Zoom \d+%/ }).click()
    await page
      .getByRole("menuitem", { name: label })
      .or(page.getByRole("menuitemradio", { name: label }))
      .click()
    await page.waitForTimeout(350)
  }
  const run = async (kind, name = kind) => {
    const stopTrace = args.trace?.split(",").includes(name.replace(/\W+/g, ""))
      ? await startTrace(page)
      : null
    const before = await metric(cdp)
    const intervals = await page.evaluate(drive, { kind, frames: FRAMES })
    const after = await metric(cdp)
    await stopTrace?.()
    const per = (key) => round(((after[key] - before[key]) * 1000) / FRAMES)
    results.push({
      size,
      kind: name,
      busy: per("TaskDuration"),
      script: per("ScriptDuration"),
      style: per("RecalcStyleDuration"),
      layout: per("LayoutDuration"),
      p50: round(quantile(intervals, 0.5)),
      p95: round(quantile(intervals, 0.95)),
      max: round(Math.max(...intervals)),
    })
    await page.waitForTimeout(500)
  }
  await run("pan")
  await run("zoom")
  await run("drag")
  await page.getByRole("button", { name: "Fit", exact: true }).click()
  await page.waitForTimeout(350)
  // Right after Fit, while cards that were never on screen are still mounting.
  await run("pan", "pan (revealing)")
  await page.waitForTimeout(1500)
  await run("pan", "pan (fit)")
  await run("zoom", "zoom (fit)")
  await run("marquee", "marquee (fit)")
  await page.keyboard.press("Escape")
  await context.close()
}
await browser.close()
console.table(results)
if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 2))
