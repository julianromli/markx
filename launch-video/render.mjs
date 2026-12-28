// Records the video: node render.mjs [output.mp4] [a|b] [index.html|v2.html]
// Needs Playwright and ffmpeg. Every frame is drawn on its own with
// window.seek, so nothing can stutter, and several pages share the work.
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { availableParallelism, tmpdir } from "node:os"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"

const { chromium } = createRequire(import.meta.url)("playwright")
const [output = "markx-launch.mp4", set = "b", film = "index.html"] =
  process.argv.slice(2)
const FPS = 60
const root = fileURLToPath(new URL(".", import.meta.url))
const work = await mkdtemp(join(tmpdir(), "markx-video-"))

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
}
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(request.url.split("?")[0]))
  try {
    const body = await readFile(join(root, path === "/" ? "index.html" : path))
    response.setHeader("content-type", TYPES[extname(path) || ".html"] ?? "")
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise((done) => server.listen(0, "127.0.0.1", done))
const url = `http://127.0.0.1:${server.address().port}/`

const browser = await chromium.launch()
async function open() {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  })
  await page.goto(url + film, { waitUntil: "networkidle" })
  await page.addStyleTag({
    content: `body { padding: 0 !important; overflow: hidden }
      #stage { position: fixed !important; inset: 0; z-index: 9; width: 1920px; border-radius: 0 !important }`,
  })
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map((i) => i.decode()))
    await FILM.ready?.()
    FILM.fit()
  })
  return page
}

// Sound first: a missing file should stop the job before the long part.
const first = await open()
const frames = await first.evaluate((fps) => DURATION * fps, FPS)
const missing = []
first.on(
  "console",
  (m) => m.text().includes("is missing") && missing.push(m.text())
)
const wave = await first.evaluate(async (set) => {
  const buffer = await SOUND.render({ set })
  const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)]
  const both = new Float32Array(left.length * 2)
  left.forEach((x, i) => ((both[2 * i] = x), (both[2 * i + 1] = right[i])))
  const bytes = new Uint8Array(both.buffer)
  let text = ""
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}, set)
if (missing.length) throw new Error(missing.join("\n"))
await writeFile(join(work, "sound.f32"), Buffer.from(wave, "base64"))

let next = 0
const pages = [first]
while (pages.length < Math.min(6, availableParallelism()))
  pages.push(await open())
await Promise.all(
  pages.map(async (page) => {
    while (next < frames) {
      const i = next++
      await page.evaluate((t) => window.seek(t), i / FPS)
      await page.screenshot({
        path: join(work, `${String(i).padStart(5, "0")}.jpg`),
        type: "jpeg",
        quality: 98,
      })
    }
  })
)
await browser.close()
server.close()

// Without these, ffmpeg rounds colours and greys turn slightly green.
const EXACT = "flags=accurate_rnd+full_chroma_int+full_chroma_inp+lanczos"

// Version 3's song is mastered much louder than the first one.
const GAIN = film === "v3.html" ? 4 : 6

// Louder for social feeds, with a limiter so the hits never clip.
execFileSync(
  "ffmpeg",
  [
    ["-v", "error", "-y", "-framerate", FPS, "-i", join(work, "%05d.jpg")],
    ["-f", "f32le", "-ar", 48000, "-ac", 2, "-i", join(work, "sound.f32")],
    [
      "-vf",
      `scale=${EXACT}:in_color_matrix=bt601:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
    ],
    ["-c:v", "libx264", "-preset", "slow", "-crf", 15, "-profile:v", "high"],
    [
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-colorspace",
      "bt709",
    ],
    [
      "-af",
      `volume=${GAIN}dB,alimiter=limit=0.7:attack=2:release=60:level=false`,
    ],
    ["-c:a", "aac", "-b:a", "256k", "-ar", 48000],
    ["-movflags", "+faststart", "-shortest", output],
  ]
    .flat()
    .map(String),
  { stdio: "inherit" }
)
await rm(work, { recursive: true })
console.log(`${output}: ${frames} frames`)
