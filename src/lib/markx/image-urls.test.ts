import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { cacheImageUrl, getCachedImageUrl, retainImageUrl } from "./image-urls"

describe("preview URL cache", () => {
  const revoke = vi.fn()

  beforeEach(() => {
    let next = 0
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: () => `blob:${(next += 1)}`,
        revokeObjectURL: revoke,
      })
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it("revokes the oldest unused URLs but never one on screen", () => {
    const release = retainImageUrl("shown")
    const shown = cacheImageUrl("shown", new Blob())
    const oldest = cacheImageUrl("oldest", new Blob())
    for (let i = 0; i < 100; i += 1) cacheImageUrl(`filler-${i}`, new Blob())

    expect(getCachedImageUrl("oldest")).toBeUndefined()
    expect(revoke).toHaveBeenCalledWith(oldest)
    expect(getCachedImageUrl("shown")).toBe(shown)

    // Once unmounted it is the newest unused URL, so it survives a while.
    release()
    expect(getCachedImageUrl("shown")).toBe(shown)
    for (let i = 0; i < 100; i += 1) cacheImageUrl(`later-${i}`, new Blob())
    expect(getCachedImageUrl("shown")).toBeUndefined()
  })
})
