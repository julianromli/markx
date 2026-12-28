import { describe, expect, it } from "vitest"

import {
  clipBitrate,
  clipSize,
  linkedVideoDefaults,
  parseVideoUrl,
  videoProvider,
} from "./video"

describe("videoProvider", () => {
  it.each([
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ", "youtube"],
    ["https://youtu.be/aqz-KE-bpKQ?t=4", "youtube"],
    ["https://www.youtube.com/shorts/aqz-KE-bpKQ", "youtube"],
    ["https://vimeo.com/76979871", "vimeo"],
    ["https://player.vimeo.com/video/76979871", "vimeo"],
    ["https://www.twitch.tv/videos/106400740", "twitch"],
    ["https://www.twitch.tv/some_channel", "twitch"],
    ["https://support.wistia.com/medias/26sk4lmiix", "wistia"],
    ["https://fast.wistia.net/embed/iframe/26sk4lmiix", "wistia"],
    ["https://cdn.test/a/movie.MP4?token=1", "file"],
    ["https://cdn.test/live/master.m3u8", "hls"],
  ])("recognizes %s", (url, provider) => {
    expect(videoProvider(url)).toBe(provider)
  })

  it.each([
    "https://example.com/page",
    "https://vimeo.com/features",
    "https://vimeo.com/123abc",
    "https://www.twitch.tv/some_channel/clip/Abc",
    "https://notyoutube.com.evil.test/watch?v=aqz-KE-bpKQ",
    "javascript:alert(1)//a.mp4",
    "file:///etc/a.mp4",
    "nonsense",
  ])("refuses %s", (url) => {
    expect(videoProvider(url)).toBeNull()
  })
})

describe("parseVideoUrl", () => {
  it("accepts a link without https", () => {
    expect(parseVideoUrl(" youtu.be/aqz-KE-bpKQ ")).toEqual({
      ok: true,
      url: "https://youtu.be/aqz-KE-bpKQ",
      provider: "youtube",
    })
  })

  it("says what it takes when the link is no video", () => {
    expect(parseVideoUrl("https://example.com")).toMatchObject({ ok: false })
    expect(parseVideoUrl("")).toMatchObject({ ok: false })
  })
})

describe("linkedVideoDefaults", () => {
  it("has a poster at once for YouTube, and a tall card for Shorts", () => {
    const video = linkedVideoDefaults("https://youtu.be/aqz-KE-bpKQ")
    expect(video.posterUrl).toContain("aqz-KE-bpKQ")
    expect(video.naturalWidth).toBeGreaterThan(video.naturalHeight)
    const short = linkedVideoDefaults(
      "https://www.youtube.com/shorts/aqz-KE-bpKQ"
    )
    expect(short.naturalHeight).toBeGreaterThan(short.naturalWidth)
  })
})

describe("clips", () => {
  it("fit the long side and round to even pixels, as H.264 needs", () => {
    expect(clipSize({ width: 3840, height: 2160 })).toEqual({
      width: 960,
      height: 540,
    })
    expect(clipSize({ width: 1080, height: 1920 })).toEqual({
      width: 540,
      height: 960,
    })
    expect(clipSize({ width: 401, height: 301 })).toEqual({
      width: 402,
      height: 302,
    })
  })

  it("stay under 2 Mbps whatever the shape", () => {
    expect(clipBitrate({ width: 960, height: 540 })).toBeLessThan(1_300_000)
    expect(clipBitrate({ width: 960, height: 960 })).toBeLessThan(2_000_000)
  })
})
