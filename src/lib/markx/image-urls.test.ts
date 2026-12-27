import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { cacheImageUrl, getCachedImageUrl, retainImageUrl } from "./image-urls"

describe("preview URL cache", () => {
  const revoke = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    let next = 0
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: () => `blob:${(next += 1)}`,
        revokeObjectURL: revoke,
      })
    )
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("revokes the oldest unused URLs but never one on screen", () => {
    const release = retainImageUrl("shown")
    const shown = cacheImageUrl("shown", new Blob())
    const oldest = cacheImageUrl("oldest", new Blob())
    for (let i = 0; i < 100; i += 1) cacheImageUrl(`filler-${i}`, new Blob())
    // Just handed out: a card may be rendering it before it retains it.
    expect(getCachedImageUrl("filler-0")).toBeDefined()
    expect(revoke).not.toHaveBeenCalled()

    vi.advanceTimersByTime(60_000)
    cacheImageUrl("one-more", new Blob())

    expect(getCachedImageUrl("oldest")).toBeUndefined()
    expect(revoke).toHaveBeenCalledWith(oldest)
    expect(getCachedImageUrl("shown")).toBe(shown)

    // Once unmounted it is the newest unused URL, so it survives a while.
    release()
    expect(getCachedImageUrl("shown")).toBe(shown)
    for (let i = 0; i < 100; i += 1) cacheImageUrl(`later-${i}`, new Blob())
    vi.advanceTimersByTime(60_000)
    cacheImageUrl("last", new Blob())
    expect(getCachedImageUrl("shown")).toBeUndefined()
  })
})
