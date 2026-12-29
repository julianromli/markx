import { imageSize } from "image-size"

import { MAX_IMAGE_BYTES } from "@/lib/markx/image-limits"
import { ToolError } from "@/lib/server/mcp/tool-error"
import { fetchOgPreview } from "@/lib/server/og-preview"
import { fetchPublicHttp } from "@/lib/server/safe-fetch"

/** Beyond this, one side of the card would shrink to a few pixels. */
const MAX_ASPECT_RATIO = 50
const TOO_LARGE = `The image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`
const WEB_PAGE =
  "That URL is a web page, not an image. Use the address of the image itself. If you have the image as a file, call add_image without url to upload it. To save the page, use add_bookmarks."

/**
 * Raster types browsers render. SVG is left out: it can carry scripts, its
 * size is often not in the file, and a model cannot look at it.
 */
const MIME_BY_TYPE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
}

export type ImageSource = {
  bytes: Uint8Array<ArrayBuffer>
  mime: string
  width: number
  height: number
}

/** Identify an image from its bytes, never from a claimed content type. */
export function identifyImage(bytes: Uint8Array<ArrayBuffer>): ImageSource {
  let size: ReturnType<typeof imageSize>
  try {
    size = imageSize(bytes)
  } catch {
    throw new ToolError("That file is not a readable image.")
  }
  const mime = size.type ? MIME_BY_TYPE[size.type] : undefined
  if (!mime) {
    throw new ToolError("Only PNG, JPEG, GIF, WebP, and AVIF images work.")
  }
  if (!size.width || !size.height) {
    throw new ToolError("Could not read the image's dimensions.")
  }
  // EXIF orientations 5-8 are rotated a quarter turn when displayed.
  const rotated = (size.orientation ?? 1) >= 5
  return {
    bytes,
    mime,
    width: rotated ? size.height : size.width,
    height: rotated ? size.width : size.height,
  }
}

/** Identify an image that will become a card on a board. */
function inspectImage(bytes: Uint8Array<ArrayBuffer>): ImageSource {
  const image = identifyImage(bytes)
  const ratio = image.width / image.height
  if (ratio > MAX_ASPECT_RATIO || ratio < 1 / MAX_ASPECT_RATIO) {
    throw new ToolError("The image is too long and thin to show on a board.")
  }
  return image
}

export function isWebPage(headers: Headers): boolean {
  return /^(text\/html|application\/xhtml\+xml)/i.test(
    headers.get("content-type") ?? ""
  )
}

async function readLimited({
  headers,
  body,
}: Pick<Response, "headers" | "body">): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) {
    void body?.cancel()
    throw new ToolError(TOO_LARGE)
  }
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_IMAGE_BYTES) {
      void reader.cancel()
      throw new ToolError(TOO_LARGE)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function download(url: string): Promise<Uint8Array<ArrayBuffer>> {
  let response: Response
  try {
    ;({ response } = await fetchPublicHttp(url, {
      headers: { accept: "image/*" },
    }))
  } catch {
    throw new ToolError("Could not download that URL.")
  }
  if (!response.ok) {
    void response.body?.cancel()
    throw new ToolError(`Downloading the image failed (${response.status}).`)
  }
  if (isWebPage(response.headers)) {
    void response.body?.cancel()
    throw new ToolError(WEB_PAGE)
  }
  try {
    return await readLimited(response)
  } catch (error) {
    if (error instanceof ToolError) throw error
    throw new ToolError("The download broke off. Try again.")
  }
}

export async function loadImageFromUrl(url: string): Promise<ImageSource> {
  return inspectImage(await download(url))
}

/** An image sent as a request body, up to the size the web app accepts. */
export async function loadImageFromRequest(
  request: Request
): Promise<ImageSource> {
  return inspectImage(await readLimited(request))
}

/** A bookmark's preview: our own copy when there is one, else the site's. */
export async function fetchBookmarkPreview(
  imageUrl: string
): Promise<Response> {
  const mirrored = await fetchOgPreview(imageUrl)
  if (mirrored) return mirrored
  const { bytes, mime } = identifyImage(await download(imageUrl))
  return new Response(bytes, {
    headers: {
      "content-type": mime,
      "content-length": String(bytes.byteLength),
    },
  })
}

export function loadImageFromBase64(data: string): ImageSource {
  let bytes: Uint8Array<ArrayBuffer>
  try {
    const binary = atob(data.replace(/^data:[^,]*,/, ""))
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  } catch {
    throw new ToolError("data must be base64-encoded image bytes.")
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new ToolError(TOO_LARGE)
  return inspectImage(bytes)
}
