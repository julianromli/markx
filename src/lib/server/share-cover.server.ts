import {
  SHARE_COVER_DESIGN,
  SHARE_COVER_HEIGHT,
  SHARE_COVER_STYLES,
  SHARE_COVER_WIDTH,
  availableCoverStyles,
  resolveCoverStyle,
  shareCover,
  shareCoverPath,
} from "@/lib/markx/share-cover"
import type {
  ShareCover,
  ShareCoverPicture,
  ShareCoverStyle,
} from "@/lib/markx/share-cover"
import type {
  SharedBoardCoverInfo,
  SharedBoardMeta,
} from "@/lib/markx/shared-board"
import {
  ogPreviewObjectKey,
  parseOgPreviewHash,
  sha256Hex,
} from "@/lib/server/og-preview-helpers"
import type { LoadedPicture } from "@/lib/server/share-cover-html"
import { loadShareCoverSource } from "@/lib/server/shared-board.server"
import type { PublicBoard } from "@/lib/server/public-board-cache.server"
import { loadPublicBoard } from "@/lib/server/public-board.server"
import { OG_IMAGE_URL } from "@/lib/site-meta"
import { loggableError } from "@/lib/server/log-error"

/**
 * Pictures travel inside the page as base64, so these bound the Worker's
 * memory. Uploads can be 20 MB, but large ones have a light preview.
 */
const MAX_PICTURE_BYTES = 4 * 1024 * 1024
const MAX_TOTAL_PICTURE_BYTES = 14 * 1024 * 1024

/** One stored cover per board and style; a new one replaces it. */
const coverKey = (boardId: string, style: ShareCoverStyle) =>
  `share-covers/${boardId}/${style}.jpg`

/**
 * Changes with anything a cover shows. The board's own version would not do:
 * the owner's workspace saves edit the board without raising it.
 */
function coverVersion(cover: ShareCover): Promise<string> {
  return sha256Hex(JSON.stringify([SHARE_COVER_DESIGN, cover])).then((hash) =>
    hash.slice(0, 16)
  )
}

/** Match `/s/:token/og` and return the token, or null for any other path. */
export function parseShareCoverPath(pathname: string): string | null {
  const match = /^\/s\/([^/]+)\/og$/.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

async function loadPictures(
  env: Env,
  files: PublicBoard["files"],
  pictures: ShareCoverPicture[]
): Promise<LoadedPicture[]> {
  const loaded: LoadedPicture[] = []
  let total = 0
  // One at a time, so the total is known before the next one is read.
  for (const { source, ratio } of pictures) {
    let key: string | undefined
    if ("assetId" in source) {
      key = Object.hasOwn(files, source.assetId)
        ? files[source.assetId].objectKey
        : undefined
    } else {
      const hash = parseOgPreviewHash(source.previewPath)
      key = hash ? ogPreviewObjectKey(hash) : undefined
    }
    const object = key ? await env.MARKX_BUCKET.get(key) : null
    if (!object) continue
    const mime = object.httpMetadata?.contentType ?? ""
    if (
      !/^image\/[\w.+-]+$/.test(mime) ||
      object.size > MAX_PICTURE_BYTES ||
      total + object.size > MAX_TOTAL_PICTURE_BYTES
    ) {
      void object.body.cancel()
      continue
    }
    total += object.size
    const base64 = Buffer.from(await object.arrayBuffer()).toString("base64")
    loaded.push({
      dataUrl: `data:${mime};base64,${base64}`,
      ratio,
      focus: "assetId" in source ? "corner" : "center",
    })
  }
  return loaded
}

/** Draw a cover and store it. Returns null when it could not be drawn. */
async function drawCover(
  env: Env,
  source: PublicBoard,
  cover: ShareCover,
  style: ShareCoverStyle,
  version: string
): Promise<ArrayBuffer | null> {
  try {
    const pictures = await loadPictures(env, source.files, cover.pictures)
    if (pictures.length === 0) return null
    // Loaded on demand: it carries a font that other requests never need.
    const { shareCoverHtml } = await import("@/lib/server/share-cover-html")
    const response = await env.BROWSER.quickAction("screenshot", {
      html: shareCoverHtml({ ...cover, style, pictures }),
      viewport: { width: SHARE_COVER_WIDTH, height: SHARE_COVER_HEIGHT },
      // JPEG at 1x stays small enough for the strictest apps to show it.
      screenshotOptions: { type: "jpeg", quality: 88 },
      gotoOptions: { waitUntil: "load", timeout: 15_000 },
      setJavaScriptEnabled: false,
    })
    if (!response.ok) {
      console.warn(
        `[markx cover] browser answered ${response.status}`,
        (await response.text()).slice(0, 300)
      )
      return null
    }
    const image = await response.arrayBuffer()
    await env.MARKX_BUCKET.put(coverKey(source.boardId, style), image, {
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { version },
    })
    return image
  } catch (error) {
    console.warn("[markx cover] could not draw a cover", loggableError(error))
    return null
  }
}

/**
 * Serve `/s/:token/og`, the link preview of a shared board. No login: like the
 * board, it is open to whoever has a link that grants anything.
 *
 * A cover is drawn on first request and stored until the board's title,
 * counts, or pictures change. The share dialog requests every available
 * style, so the cover normally exists before the link is posted.
 *
 * Without a cover, crawlers are sent to the site's default image. A request
 * for one `style` comes from the dialog, which handles the error itself.
 */
export async function serveShareCover(
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">
): Promise<Response | null> {
  const url = new URL(request.url)
  const token = parseShareCoverPath(url.pathname)
  if (!token) return null

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 })
  }

  const asked = url.searchParams.get("style")
  const missing = (status: 404 | 503) =>
    asked
      ? new Response(null, {
          status,
          headers: { "Cache-Control": "no-store" },
        })
      : new Response(null, {
          status: 302,
          headers: {
            Location: OG_IMAGE_URL,
            "Cache-Control": "no-store",
          },
        })

  // The dialog asks right after an edit, before the owner posts the link, and
  // social sites keep the first image they see. So it gets the latest board,
  // which also refreshes the copy that crawlers are answered from.
  const source = await loadPublicBoard(token, {
    fresh: asked !== null,
  }).catch(() => null)
  if (!source) return missing(404)
  const cover = shareCover(source.slice, source.title)
  const style = resolveCoverStyle(
    asked ?? source.coverStyle,
    cover.pictures.length
  )
  if (!style || (asked && asked !== style)) return missing(404)

  const version = await coverVersion(cover)
  const headers = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  }
  const stored = await env.MARKX_BUCKET.get(coverKey(source.boardId, style))
  if (stored?.customMetadata?.version === version) {
    return new Response(request.method === "HEAD" ? null : stored.body, {
      headers,
    })
  }
  void stored?.body.cancel()

  // A picture may have finished uploading after the copy was made.
  const isComplete = cover.pictures.every(
    ({ source: picture }) =>
      !("assetId" in picture) || Object.hasOwn(source.files, picture.assetId)
  )
  const board = isComplete
    ? source
    : await loadPublicBoard(token, { fresh: true }).catch(() => source)
  if (!board) return missing(404)
  const drawing = drawCover(env, board, cover, style, version)
  // Crawlers give up early. Finish anyway, so their next try finds the cover.
  ctx.waitUntil(drawing)
  const image = await drawing
  if (!image) return missing(503)
  return new Response(request.method === "HEAD" ? null : image, { headers })
}

/** Link preview settings for the share dialog. The caller checks access. */
export async function getShareCoverInfo(
  boardId: string
): Promise<SharedBoardCoverInfo | null> {
  const source = await loadShareCoverSource(boardId)
  if (!source) return null
  const cover = shareCover(source.slice, source.title)
  const count = cover.pictures.length
  return {
    style: resolveCoverStyle(source.coverStyle, count) ?? "board",
    available: availableCoverStyles(count),
    version: await coverVersion(cover),
  }
}

/** Metadata of a share link, or null when the link grants nothing. */
export async function getShareMeta(
  token: string,
  origin: string
): Promise<SharedBoardMeta | null> {
  const source = await loadPublicBoard(token)
  if (!source) return null
  const cover = shareCover(source.slice, source.title)
  const style = resolveCoverStyle(source.coverStyle, cover.pictures.length)
  // The style is part of the version here, so a new pick is a new address and
  // sites that cached the old image fetch this one.
  const version = `${await coverVersion(cover)}-${style}`
  return {
    title: source.title,
    description:
      cover.summary && cover.summary !== "Empty"
        ? `${cover.summary} on a markx board.`
        : "A board on markx.",
    url: `${origin}/s/${encodeURIComponent(token)}`,
    imageUrl: style ? origin + shareCoverPath(token, version) : null,
  }
}

/** Remove a board's covers once it is no longer shared. */
export async function deleteShareCovers(boardId: string): Promise<void> {
  const { env } = await import("cloudflare:workers")
  await env.MARKX_BUCKET.delete(
    SHARE_COVER_STYLES.map((style) => coverKey(boardId, style))
  ).catch((error: unknown) => {
    // Unreachable without a link either way; do not fail the unshare.
    console.warn("[markx cover] could not delete covers", loggableError(error))
  })
}
