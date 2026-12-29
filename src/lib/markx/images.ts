import { assetFileName } from "./asset-file-name"
import { MAX_IMAGE_BYTES } from "./image-limits"
import { cacheImageUrl, getCachedImageUrl, sharedAssetUrl } from "./image-urls"
import { store } from "./store"
import { getImageBlob } from "./storage"
import type { BoardImage } from "./types"

/**
 * Preview target: a card is 480 units on its long side, so this is crisp at
 * 100% zoom on a 2x display. The short side keeps a floor so a full-page
 * screenshot stays readable, and the area cap bounds decode memory.
 */
const PREVIEW_LONG_SIDE = 960
const PREVIEW_MIN_SHORT_SIDE = 480
const PREVIEW_MAX_PIXELS = 4_000_000
const PREVIEW_QUALITY = 0.82
/** An unscaled original this light is its own preview. */
const PREVIEW_SKIP_BYTES = 150 * 1024
/** A raster preview would only make an SVG heavier. */
const NO_PREVIEW_TYPES = new Set(["image/svg+xml"])

export type PreparedImage = {
  /** The file's bytes, untouched. */
  original: Blob
  /** Compressed copy for the board, or null to render the original. */
  preview: Blob | null
  mime: string
  naturalWidth: number
  naturalHeight: number
}

type Size = { width: number; height: number }

export function previewSize({ width, height }: Size): Size {
  const long = Math.max(width, height)
  const short = Math.min(width, height)
  const scale = Math.min(
    1,
    Math.max(PREVIEW_LONG_SIDE / long, PREVIEW_MIN_SHORT_SIDE / short),
    Math.sqrt(PREVIEW_MAX_PIXELS / (width * height))
  )
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/* ------------------------------------------------------------------ */
/* Resolving stored assets                                            */
/* ------------------------------------------------------------------ */

/**
 * Who serves an image's bytes: the user's own storage, a shared board opened
 * through its public link, or one opened as a signed-in member. The assets of
 * a shared board belong to its owner, so a member's own storage lacks them.
 */
export type ImageSource =
  | { kind: "own" }
  | { kind: "link"; token: string }
  | { kind: "board"; boardId: string }

export const OWN_IMAGES: ImageSource = { kind: "own" }

const pendingBlobs = new Map<string, Promise<Blob | undefined>>()

async function fetchImageBlob(
  assetId: string,
  source: ImageSource
): Promise<Blob | undefined> {
  if (source.kind === "own") return store.getSyncEngine()?.fetchAsset(assetId)
  let response: Response
  if (source.kind === "link") {
    response = await fetch(sharedAssetUrl(source.token, assetId))
  } else {
    const { fetchSharedBoardImage } = await import("@/lib/server/shared-board")
    response = await fetchSharedBoardImage({
      data: { boardId: source.boardId, imageId: assetId },
    })
  }
  return response.ok ? response.blob() : undefined
}

/**
 * Resolve an image blob: local IndexedDB cache first, then the network.
 * Returns `undefined` when the blob cannot be found (e.g. offline and not
 * cached). Concurrent callers share one lookup.
 */
export function resolveImageBlob(
  assetId: string,
  source: ImageSource
): Promise<Blob | undefined> {
  const pending = pendingBlobs.get(assetId)
  if (pending) return pending
  const request = (async () => {
    const cached = await getImageBlob(assetId)
    return cached ?? fetchImageBlob(assetId, source)
  })().finally(() => pendingBlobs.delete(assetId))
  pendingBlobs.set(assetId, request)
  return request
}

export type ResolvedPreview = { assetId: string; url: string }

/** Object URL of the first asset that can be loaded, in order of preference. */
export async function resolvePreview(
  assetIds: readonly string[],
  source: ImageSource
): Promise<ResolvedPreview | undefined> {
  for (const assetId of assetIds) {
    const cached = getCachedImageUrl(assetId)
    if (cached) return { assetId, url: cached }
    const blob = await resolveImageBlob(assetId, source).catch(() => undefined)
    if (blob) return { assetId, url: cacheImageUrl(assetId, blob) }
  }
  return undefined
}

/* ------------------------------------------------------------------ */
/* Preparing new files                                                */
/* ------------------------------------------------------------------ */

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("Image could not be decoded"))
      img.src = url
    })
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function encode(
  source: CanvasImageSource,
  { width, height }: Size,
  type: string,
  quality?: number
): Promise<Blob | null> {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  canvas.getContext("2d")?.drawImage(source, 0, 0, width, height)
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

/** Compressed still of a video frame or of the first frame of a GIF. */
export async function createStillPreview(
  source: CanvasImageSource,
  natural: Size
): Promise<Blob | null> {
  const size = previewSize(natural)
  const webp = await encode(source, size, "image/webp", PREVIEW_QUALITY)
  return webp?.type === "image/webp"
    ? webp
    : encode(source, size, "image/jpeg", PREVIEW_QUALITY)
}

/** First frame of a GIF, without keeping the full-size frame in memory. */
export async function createGifStill(
  file: Blob,
  natural: Size
): Promise<Blob | null> {
  const frame = await createImageBitmap(file)
  try {
    return await createStillPreview(frame, natural)
  } finally {
    frame.close()
  }
}

/** Compressed copy for the board, or null when the original is as good. */
export async function createPreview(
  file: Blob,
  natural: Size
): Promise<Blob | null> {
  if (NO_PREVIEW_TYPES.has(file.type)) return null
  const size = previewSize(natural)
  // The board shows a GIF as a still until it is hovered.
  if (file.type === "image/gif") {
    return createGifStill(file, natural)
  }
  const downscaled = size.width < natural.width
  if (!downscaled && file.size <= PREVIEW_SKIP_BYTES) return null

  // Decodes and downsamples off the main thread, straight to preview size.
  const bitmap = await createImageBitmap(file, {
    resizeWidth: size.width,
    resizeHeight: size.height,
    resizeQuality: "high",
  })
  try {
    let preview = await encode(bitmap, size, "image/webp", PREVIEW_QUALITY)
    // Browsers without a WebP encoder return PNG, which is heavy for photos.
    if (preview?.type !== "image/webp" && file.type === "image/jpeg") {
      preview = await encode(bitmap, size, "image/jpeg", PREVIEW_QUALITY)
    }
    // A smaller bitmap is worth keeping even when the file is not smaller:
    // decoded pixels are what make panning a full board slow.
    return preview && (downscaled || preview.size < file.size) ? preview : null
  } finally {
    bitmap.close()
  }
}

/** Returns null when the file is too large or the browser can't show it. */
export async function prepareImage(file: File): Promise<PreparedImage | null> {
  if (!file.type.startsWith("image/") || file.size > MAX_IMAGE_BYTES) {
    return null
  }

  const element = await loadImageElement(file).catch(() => null)
  if (!element?.naturalWidth || !element.naturalHeight) return null
  const { naturalWidth, naturalHeight } = element

  const preview = await createPreview(file, {
    width: naturalWidth,
    height: naturalHeight,
  }).catch(() => null)

  return {
    original: new Blob([file], { type: file.type }),
    preview,
    mime: file.type,
    naturalWidth,
    naturalHeight,
  }
}

/* ------------------------------------------------------------------ */
/* Copy + download                                                    */
/* ------------------------------------------------------------------ */

/** PNG is the only image type every browser can put on the clipboard. */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob
  const element = await loadImageElement(blob)
  const size = { width: element.naturalWidth, height: element.naturalHeight }
  const png = await encode(element, size, "image/png")
  if (!png) throw new Error("Image could not be converted")
  return png
}

async function requireOriginal(
  image: BoardImage,
  source: ImageSource
): Promise<Blob> {
  const blob = await resolveImageBlob(image.imageId, source)
  if (!blob) throw new Error("Original is not available")
  return blob
}

/**
 * Copy the original at full resolution. The clipboard gets a promise rather
 * than finished bytes: Safari only allows the write inside the user gesture.
 */
export async function copyOriginal(
  image: BoardImage,
  source: ImageSource
): Promise<void> {
  const png = requireOriginal(image, source).then(toPng)
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
}

/** Save the original file, byte for byte. */
export async function downloadOriginal(
  image: BoardImage,
  source: ImageSource
): Promise<void> {
  const blob = await requireOriginal(image, source)
  downloadBlob(blob, assetFileName(image.id, blob.type || image.mime))
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  // The download reads the URL after this task; release it once it has.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
