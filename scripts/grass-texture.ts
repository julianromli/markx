/**
 * Draws the grass tile of the soccer field background.
 *
 *   bun scripts/grass-texture.ts
 *
 * Thousands of short blades seen from above, dark ones first and sunlit ones
 * last. Blades that cross an edge are drawn again on the other side, so the
 * tile repeats without a seam. It holds only fine detail: larger patches would
 * show up as a pattern once repeated.
 */
import { writeFileSync } from "node:fs"
import { join } from "node:path"

import { chromium } from "@playwright/test"

const OUT = join(import.meta.dirname, "../src/assets/markx/grass.webp")

const browser = await chromium.launch()
const page = await browser.newPage()
const dataUrl = await page.evaluate(() => {
  /** Drawn at half this size, for sharp screens. */
  const SIZE = 640
  let seed = 7
  const random = () => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "hsl(108 45% 17%)"
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.lineCap = "round"

  const LAYERS = [
    { blades: 9000, light: 20, spread: 5, length: 20, width: 3.2 },
    { blades: 9000, light: 26, spread: 6, length: 18, width: 2.6 },
    { blades: 6000, light: 32, spread: 6, length: 16, width: 2.1 },
    { blades: 1500, light: 41, spread: 7, length: 13, width: 1.5 },
  ]
  for (const { blades, light, spread, length, width } of LAYERS) {
    for (let i = 0; i < blades; i += 1) {
      const x = random() * SIZE
      const y = random() * SIZE
      // Mostly upright, as if mown in one direction, but never combed.
      const angle = -Math.PI / 2 + (random() + random() - 1) * 1.5
      const reach = length * (0.5 + random() * 0.8)
      const dx = Math.cos(angle) * reach
      const dy = Math.sin(angle) * reach
      const bend = (random() - 0.5) * reach * 0.5
      const hue = 96 + random() * 22
      const lightness = light + (random() - 0.5) * 2 * spread
      ctx.strokeStyle = `hsl(${hue} ${42 + random() * 14}% ${lightness}%)`
      ctx.lineWidth = width * (0.6 + random() * 0.6)
      for (const ox of [-SIZE, 0, SIZE]) {
        for (const oy of [-SIZE, 0, SIZE]) {
          const sx = x + ox
          const sy = y + oy
          if (sx < -40 || sy < -40 || sx > SIZE + 40 || sy > SIZE + 40) continue
          ctx.beginPath()
          ctx.moveTo(sx, sy)
          ctx.quadraticCurveTo(
            sx + dx / 2 + bend,
            sy + dy / 2,
            sx + dx,
            sy + dy
          )
          ctx.stroke()
        }
      }
    }
  }
  return canvas.toDataURL("image/webp", 0.55)
})
await browser.close()

const image = Buffer.from(dataUrl.split(",")[1], "base64")
writeFileSync(OUT, image)
console.log(`${OUT}: ${Math.round(image.length / 1024)} KB`)
