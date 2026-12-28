// Renders the pictures in cards.html to ../assets. Needs Playwright:
//   node art/render.mjs
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

const { chromium } = createRequire(import.meta.url)("playwright")
const here = new URL(".", import.meta.url)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 5200 } })
await page.goto(new URL("cards.html", here).href)
await page.evaluate(() => document.fonts.ready)
for (const id of ["kit", "saas", "app", "repo", "type", "poster", "palette"])
  await page.locator(`#${id}`).screenshot({
    path: fileURLToPath(new URL(`../assets/${id}.jpg`, here)),
    type: "jpeg",
    quality: 88,
  })
await browser.close()
