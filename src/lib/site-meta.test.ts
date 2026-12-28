import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

import { OG_IMAGE_URL, SITE_URL, privateHead, publicHead } from "./site-meta"

const NOINDEX = { name: "robots", content: "noindex" }

describe("page heads", () => {
  it("gives a public page its own canonical and preview URL", () => {
    const head = publicHead({ path: "/privacy", title: "T", description: "D" })
    const url = `${SITE_URL}/privacy`
    expect(head.links).toEqual([{ rel: "canonical", href: url }])
    expect(head.meta).toContainEqual({ property: "og:url", content: url })
    expect(head.meta).toContainEqual({ property: "og:title", content: "T" })
    expect(head.meta).not.toContainEqual(NOINDEX)
  })

  it("keeps a private page out of search, with no canonical", () => {
    const head = privateHead("T")
    expect(head.meta).toContainEqual(NOINDEX)
    expect(head).not.toHaveProperty("links")
  })
})

it("declares the real size of the preview image", () => {
  const file = new URL(OG_IMAGE_URL).pathname
  const png = readFileSync(`public${file}`)
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
})
