import type { BoardImage } from "./types"
import { parseYoutubeVideoId, youtubeThumbnailUrl } from "./youtube"

/** `mime` of a video that plays from a link; its real type is not known. */
export const LINKED_VIDEO_MIME = "video/x-link"

/** Followed by the asset id; see `media-route.ts`. */
export const VIDEO_UPLOAD_PATH = "/api/video/"

/** The board plays at most this much of an uploaded video, on a loop. */
export const CLIP_MAX_SECONDS = 60
/** Long side of the board's copy: sharp on a 2x screen at default size. */
export const CLIP_LONG_SIDE = 960
/** Video files browsers open; everything else is offered as a bookmark. */
export const VIDEO_FILE_ACCEPT = "video/*,.mp4,.m4v,.mov,.webm"

export type VideoProvider =
  "youtube" | "vimeo" | "twitch" | "wistia" | "hls" | "file"

export const PROVIDER_NAMES: Record<VideoProvider, string> = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  twitch: "Twitch",
  wistia: "Wistia",
  hls: "Stream",
  file: "Video file",
}

export function isVideo(media: Pick<BoardImage, "mime">): boolean {
  return media.mime.startsWith("video/")
}

export function isGif(media: Pick<BoardImage, "mime">): boolean {
  return media.mime === "image/gif"
}

/** Media that moves, so the board plays it on hover. */
export function isPlayable(media: Pick<BoardImage, "mime">): boolean {
  return isVideo(media) || isGif(media)
}

const isHost = (hostname: string, domain: string) =>
  hostname === domain || hostname.endsWith(`.${domain}`)

/** Who plays this URL, or null when it does not point at a video. */
export function videoProvider(link: string): VideoProvider | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname

  // Before the services: they serve plain files from their own domains too.
  if (/\.(mp4|m4v|webm|mov|ogv)$/i.test(path)) return "file"
  if (/\.m3u8$/i.test(path)) return "hls"
  if (parseYoutubeVideoId(link)) return "youtube"
  if (
    isHost(host, "vimeo.com") &&
    /^\/(event\/|video\/|channels\/[^/]+\/)?\d+(\/|$)/.test(path)
  ) {
    return "vimeo"
  }
  // Clips cannot be embedded by the player, and other pages are not videos.
  if (
    (host === "twitch.tv" ||
      host === "www.twitch.tv" ||
      host === "m.twitch.tv") &&
    /^\/(videos\/\d+|[a-z0-9_]{3,25})\/?$/i.test(path)
  ) {
    return "twitch"
  }
  if (
    (isHost(host, "wistia.com") || isHost(host, "wistia.net")) &&
    /\/(medias|embed\/(iframe|medias))\/[a-z0-9]+/i.test(path)
  ) {
    return "wistia"
  }
  return null
}

export type ParsedVideoUrl =
  | { ok: true; url: string; provider: VideoProvider }
  | { ok: false; reason: string }

export function parseVideoUrl(input: string): ParsedVideoUrl {
  const text = input.trim()
  if (!text) return { ok: false, reason: "Enter a video link." }
  const link = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`
  const provider = videoProvider(link)
  return provider
    ? { ok: true, url: new URL(link).href, provider }
    : {
        ok: false,
        reason:
          "Use a YouTube, Vimeo, Twitch, or Wistia video, or a link to an MP4, WebM, MOV, or HLS file.",
      }
}

/** Shown at once, before the page's own title and image are known. */
export function linkedVideoDefaults(
  url: string
): Pick<
  BoardImage,
  | "imageId"
  | "mime"
  | "videoUrl"
  | "posterUrl"
  | "naturalWidth"
  | "naturalHeight"
> {
  const youtubeId = parseYoutubeVideoId(url)
  const vertical = youtubeId !== null && /\/shorts\//.test(url)
  return {
    imageId: "",
    mime: LINKED_VIDEO_MIME,
    videoUrl: url,
    ...(youtubeId ? { posterUrl: youtubeThumbnailUrl(youtubeId) } : {}),
    naturalWidth: vertical ? 720 : 1280,
    naturalHeight: vertical ? 1280 : 720,
  }
}

/** Fit within the clip's long side, on even pixels as H.264 requires. */
export function clipSize(size: { width: number; height: number }): {
  width: number
  height: number
} {
  const scale = Math.min(1, CLIP_LONG_SIDE / Math.max(size.width, size.height))
  const even = (value: number) =>
    Math.max(2, Math.round((value * scale) / 2) * 2)
  return { width: even(size.width), height: even(size.height) }
}

/** Bits per second for a clip: about 1.2 Mbps at 960x540, 30 fps. */
export function clipBitrate({
  width,
  height,
}: {
  width: number
  height: number
}): number {
  return Math.round(
    Math.max(300_000, Math.min(1_800_000, width * height * 2.3))
  )
}
