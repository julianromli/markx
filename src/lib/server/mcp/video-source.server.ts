import { CustomSource, Input, MP4, QTFF, WEBM } from "mediabunny"

import { MAX_VIDEO_BYTES } from "@/lib/markx/image-limits"
import { assetKey } from "@/lib/server/asset-helpers"
import { streamVideoAssetForUser } from "@/lib/server/assets.server"
import { STORAGE_FULL, ToolError } from "@/lib/server/mcp/tool-error"
import { fetchPublicHttp } from "@/lib/server/safe-fetch"

export type StoredVideo = { mime: string; width: number; height: number }

/** Enough to tell the container: an `ftyp` box, or a WebM header. */
const HEAD_BYTES = 64
/** Shorter than the minute after which AI apps give up on a tool. */
const DOWNLOAD_TIMEOUT_MS = 45_000

const WEB_PAGE =
  "That URL is a web page, not a video file. Use add_bookmarks to save the page."
const UNSUPPORTED = "Only MP4, MOV, and WebM videos work."

export const LINK_USED =
  "This upload link was already used. Call create_video_upload for a new one."

/** `ftyp` brands of files that share the MP4 container but are no videos. */
const OTHER_BRANDS = /^(avif|avis|hei[cfsx]|hev[cx]|mif1|msf1|M4[AB] )$/
/** Boxes that open a QuickTime file from before `ftyp` existed. */
const QUICKTIME_BOXES = new Set(["moov", "mdat", "wide", "free", "skip"])

/** Identify a video from its first bytes, never from a claimed type. */
export function sniffVideoType(head: Uint8Array): string | null {
  const text = String.fromCharCode(...head.subarray(0, HEAD_BYTES))
  if (text.startsWith("\x1a\x45\xdf\xa3")) {
    // Browsers play WebM, but not other Matroska files.
    return text.includes("webm") ? "video/webm" : null
  }
  const box = text.slice(4, 8)
  if (box !== "ftyp") return QUICKTIME_BOXES.has(box) ? "video/quicktime" : null
  const brand = text.slice(8, 12)
  if (OTHER_BRANDS.test(brand)) return null
  return brand === "qt  " ? "video/quicktime" : "video/mp4"
}

/** Displayed size of a stored video, from a few small reads. */
async function readVideoSize(
  objectKey: string,
  size: number
): Promise<{ width: number; height: number } | null> {
  const { env } = await import("cloudflare:workers")
  const input = new Input({
    formats: [MP4, QTFF, WEBM],
    source: new CustomSource({
      getSize: () => size,
      read: async (start, end) => {
        const part = await env.MARKX_BUCKET.get(objectKey, {
          range: { offset: start, length: end - start },
        })
        if (!part) throw new Error("The stored video is gone")
        return new Uint8Array(await part.arrayBuffer())
      },
      prefetchProfile: "fileSystem",
    }),
  })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return null
    const [width, height] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
    ])
    return width > 0 && height > 0 ? { width, height } : null
  } catch (error) {
    console.warn("[markx mcp] could not read a video", error)
    return null
  } finally {
    input.dispose()
  }
}

/**
 * Stream a video into the owner's storage without holding it in memory. It
 * stays pending until a board that uses it is saved; if it turns out not to be
 * a video, nothing refers to it and the cleanup takes it.
 */
export async function storeVideo(
  ownerUserId: string,
  assetId: string,
  source: { body: ReadableStream<Uint8Array>; size: number }
): Promise<StoredVideo> {
  const { body, size } = source
  const reader = body.getReader()
  let head = new Uint8Array(0)
  while (head.byteLength < HEAD_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    const joined = new Uint8Array(head.byteLength + value.byteLength)
    joined.set(head)
    joined.set(value, head.byteLength)
    head = joined
  }
  const mime = sniffVideoType(head)
  if (!mime) {
    void reader.cancel().catch(() => undefined)
    throw new ToolError(UNSUPPORTED)
  }
  reader.releaseLock()

  // Put the bytes that were looked at back in front of the rest.
  const { readable, writable } = new FixedLengthStream(size)
  const pump = async () => {
    const writer = writable.getWriter()
    await writer.write(head)
    writer.releaseLock()
    await body.pipeTo(writable)
  }
  // A failure reaches the upload below, which reads the other end.
  pump().catch(() => undefined)

  // Two uploads through one link must not write to the same place, so the
  // first to get here takes the id for good.
  const stored = await streamVideoAssetForUser(ownerUserId, {
    assetId,
    mime,
    size,
    body: readable,
    onlyNew: true,
  }).catch((error: unknown) => {
    void readable.cancel().catch(() => undefined)
    throw error
  })
  if (!stored.ok) {
    void readable.cancel().catch(() => undefined)
    throw new ToolError(
      stored.reason === "storage_full" ? STORAGE_FULL : LINK_USED
    )
  }

  const dimensions = await readVideoSize(assetKey(ownerUserId, assetId), size)
  if (!dimensions) {
    throw new ToolError(`That file has no readable picture. ${UNSUPPORTED}`)
  }
  return { mime, ...dimensions }
}

/** The file may well play in a browser, but markx cannot keep a copy. */
export class CannotCopyError extends Error {}

export async function copyVideoFromUrl(
  ownerUserId: string,
  assetId: string,
  url: string
): Promise<StoredVideo> {
  let response: Response
  try {
    ;({ response } = await fetchPublicHttp(url, {
      headers: { accept: "video/*" },
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
    }))
  } catch {
    throw new CannotCopyError("the site did not answer")
  }
  const { body, headers, status } = response
  const size = Number(headers.get("content-length") ?? 0)
  const isPage = /^(text\/html|application\/xhtml\+xml)/i.test(
    headers.get("content-type") ?? ""
  )
  const problem = !response.ok
    ? `the site answered ${status}`
    : isPage || !body || !(size > 0)
      ? "the site does not say how large the file is"
      : size > MAX_VIDEO_BYTES
        ? `it is larger than ${MAX_VIDEO_BYTES / 1_000_000} MB`
        : null
  if (problem || !body) {
    void body?.cancel().catch(() => undefined)
    if (status === 404 || status === 410) {
      throw new ToolError(`There is no file at that URL (${status}).`)
    }
    if (response.ok && isPage) throw new ToolError(WEB_PAGE)
    throw new CannotCopyError(problem ?? "the file is empty")
  }
  try {
    return await storeVideo(ownerUserId, assetId, { body, size })
  } catch (error) {
    if (error instanceof ToolError) throw error
    console.warn("[markx mcp] could not copy a video", error)
    throw new CannotCopyError("the download broke off or took too long")
  }
}
