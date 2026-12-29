import { nanoid } from "nanoid"

import { assetFileName } from "./asset-file-name"
import { MAX_MEDIA_LINKS, MAX_VIDEO_BYTES } from "./image-limits"
import { cacheImageUrl, getCachedImageUrl, sharedAssetUrl } from "./image-urls"
import {
  OWN_IMAGES,
  createGifStill,
  createPreview,
  createStillPreview,
  downloadBlob,
  resolveImageBlob,
} from "./images"
import type { ImageSource, PreparedImage } from "./images"
import { store } from "./store"
import type { MediaPatch } from "./store"
import { getImageBlob, saveImageBlobs } from "./storage"
import type { BoardImage } from "./types"
import type { ClipFile, ClipRequest, ClipResult } from "./clip.worker"
import {
  isGif,
  isPlayable,
  isVideo,
  linkedVideoDefaults,
  videoProvider,
} from "./video"

/* ------------------------------------------------------------------ */
/* Preparing new files                                                */
/* ------------------------------------------------------------------ */

const TYPE_BY_EXTENSION: Partial<Record<string, string>> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
}

/** Some systems report no type for a video, mostly for MOV files. */
function videoType(file: File): string | null {
  if (file.type.startsWith("video/")) return file.type
  if (file.type) return null
  return (
    TYPE_BY_EXTENSION[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null
  )
}

export function isVideoFile(file: File): boolean {
  return videoType(file) !== null
}

const VIDEO_LOAD_TIMEOUT_MS = 15_000
/** Where to look for a still when the video opens on a black frame. */
const POSTER_FALLBACK_S = 1
const DARK_LUMINANCE = 12

function once(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Video took too long (${event})`)),
      VIDEO_LOAD_TIMEOUT_MS
    )
    const settle = (finish: () => void) => () => {
      clearTimeout(timer)
      finish()
    }
    video.addEventListener(event, settle(resolve), { once: true })
    video.addEventListener(
      "error",
      settle(() => reject(new Error("Video cannot be played"))),
      { once: true }
    )
  })
}

async function seek(video: HTMLVideoElement, time: number): Promise<void> {
  const seeked = once(video, "seeked")
  video.currentTime = time
  await seeked
}

function isDark(video: HTMLVideoElement): boolean {
  const canvas = document.createElement("canvas")
  canvas.width = 16
  canvas.height = 16
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) return false
  context.drawImage(video, 0, 0, 16, 16)
  const { data } = context.getImageData(0, 0, 16, 16)
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
  }
  return sum / (data.length / 4) < DARK_LUMINANCE
}

/** Size and still of a video, or null when it has no picture. */
async function readVideo(
  url: string,
  crossOrigin?: "anonymous"
): Promise<Omit<PreparedImage, "original" | "mime"> | null> {
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  if (crossOrigin) video.crossOrigin = crossOrigin
  try {
    // The first frame is ready with this event; no seek needed.
    const loaded = once(video, "loadeddata")
    video.src = url
    // iOS loads no frames until it is asked to.
    video.load()
    await loaded
    const { videoWidth, videoHeight, duration } = video
    if (!videoWidth || !videoHeight) return null

    const natural = { width: videoWidth, height: videoHeight }
    let preview: Blob | null = null
    try {
      // Many videos fade in from black, which looks like an empty card.
      if (isDark(video) && duration > POSTER_FALLBACK_S * 2) {
        await seek(video, POSTER_FALLBACK_S)
      }
      preview = await createStillPreview(video, natural)
    } catch {
      // Without a still, the card shows a placeholder until it plays.
    }
    return { preview, naturalWidth: videoWidth, naturalHeight: videoHeight }
  } finally {
    video.removeAttribute("src")
    video.load()
  }
}

/** Returns null when the file is too large or the browser can't play it. */
export async function prepareVideo(file: File): Promise<PreparedImage | null> {
  const mime = videoType(file)
  if (!mime || file.size > MAX_VIDEO_BYTES) return null
  const url = URL.createObjectURL(file)
  try {
    const read = await readVideo(url)
    return read && { ...read, original: new Blob([file], { type: mime }), mime }
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

export type LinkedVideo = Omit<
  ReturnType<typeof linkedVideoDefaults>,
  "imageId"
> & { original: null; preview: Blob | null }

/**
 * What is known about a linked video before it is on the board. Services get
 * their title and image later; a plain file is asked for its real size.
 */
export async function prepareLinkedVideo(url: string): Promise<LinkedVideo> {
  const { imageId: _none, ...defaults } = linkedVideoDefaults(url)
  const linked = { ...defaults, original: null, preview: null }
  if (videoProvider(url) !== "file") return linked
  // Reading pixels needs the other site's permission; the size does not.
  const read =
    (await readVideo(url, "anonymous").catch(() => null)) ??
    (await readVideo(url).catch(() => null))
  return read ? { ...linked, ...read } : linked
}

/* ------------------------------------------------------------------ */
/* The board's compressed copy                                        */
/* ------------------------------------------------------------------ */

/** Stop the worker when idle: it holds the codec library and its buffers. */
const WORKER_IDLE_MS = 30_000

let worker: Worker | null = null
let idleTimer: ReturnType<typeof setTimeout> | undefined
let nextRequest = 1
let queue: Promise<unknown> = Promise.resolve()

function runWorker(file: ClipFile): Promise<Blob | null> {
  clearTimeout(idleTimer)
  worker ??= new Worker(new URL("./clip.worker.ts", import.meta.url), {
    type: "module",
  })
  const current = worker
  const id = nextRequest++
  return new Promise<Blob | null>((resolve) => {
    const finish = (clip: Blob | null) => {
      current.removeEventListener("message", onMessage)
      current.removeEventListener("error", onError)
      idleTimer = setTimeout(() => {
        current.terminate()
        if (worker === current) worker = null
      }, WORKER_IDLE_MS)
      resolve(clip)
    }
    const onMessage = ({ data }: MessageEvent<ClipResult>) => {
      if (data.id !== id) return
      if (data.error) {
        console.warn("[markx video] could not make a clip", data.error)
      }
      finish(data.clip)
    }
    const onError = () => finish(null)
    current.addEventListener("message", onMessage)
    current.addEventListener("error", onError)
    current.postMessage({ id, file } satisfies ClipRequest)
  })
}

/** One at a time: phones have few hardware encoders and little memory. */
function makeClip(file: ClipFile): Promise<Blob | null> {
  if (typeof Worker === "undefined") return Promise.resolve(null)
  const clip = queue.then(() => runWorker(file))
  queue = clip.catch(() => undefined)
  return clip.catch(() => null)
}

const attempted = new Set<string>()

/** Address of a video that this device does not have, for the clip worker. */
async function findCloudVideo(item: BoardImage): Promise<ClipFile | null> {
  if (!isVideo(item) || !store.getSyncEngine()) return null
  const path = await mediaLink(item.imageId, { kind: "own" }).catch(() => null)
  return path
    ? { url: new URL(path, window.location.origin).href, type: item.mime }
    : null
}

/**
 * Give an item of the user's own workspace its clip, if it has none. Runs
 * after a file is added. Also on hover, for GIFs from before clips existed, for
 * videos whose tab was closed too early, and for those an AI app added.
 */
export async function ensureClip(
  item: BoardImage,
  original?: Blob
): Promise<void> {
  const { imageId } = item
  if (item.clipId || !imageId || !isPlayable(item)) return
  if (attempted.has(imageId)) return
  attempted.add(imageId)
  // Cards ask for their still first, and it is usually ready before the clip.
  const still = stillsInProgress.get(imageId)

  const file =
    original ??
    (await getImageBlob(imageId).catch(() => undefined)) ??
    (isGif(item) ? await store.getSyncEngine()?.fetchAsset(imageId) : undefined)
  const source = file ?? (await findCloudVideo(item))
  const clip = source && (await makeClip(source))
  if (!clip) return

  const clipId = nanoid()
  const assets = [{ imageId: clipId, blob: clip, mime: clip.type }]
  const patch: MediaPatch = { clipId }
  if (!item.thumbId && file && isGif(item) && !(await still)) {
    const made = await createGifStill(file, {
      width: item.naturalWidth,
      height: item.naturalHeight,
    }).catch(() => null)
    if (made) {
      patch.thumbId = nanoid()
      assets.push({ imageId: patch.thumbId, blob: made, mime: made.type })
      cacheImageUrl(patch.thumbId, made)
    }
  }
  await saveMadeAssets(assets)
  cacheImageUrl(clipId, clip)
  // Deleted meanwhile: nothing refers to the files, so the sweep takes them.
  store.actions.completeMedia(item.id, patch)
}

/** Loading can fail in passing, but some videos no browser here can decode. */
const MAX_STILL_ATTEMPTS = 3
const stillAttempts = new Map<string, number>()
const stillsInProgress = new Map<string, Promise<boolean>>()
/** Several at once: each mostly waits for the start of its video. */
const MAX_STILLS_AT_ONCE = 4
let stillsRunning = 0
const stillsWaiting: Array<() => void> = []

async function whenStillSlotFree<T>(run: () => Promise<T>): Promise<T> {
  if (stillsRunning >= MAX_STILLS_AT_ONCE) {
    // Woken by the one that ends, which hands over its slot.
    await new Promise<void>((resolve) => stillsWaiting.push(resolve))
  } else stillsRunning += 1
  try {
    return await run()
  } finally {
    const next = stillsWaiting.shift()
    if (next) next()
    else stillsRunning -= 1
  }
}

/**
 * Give an image or uploaded video of the user's own workspace the light still
 * that the board shows, if it has none. An AI app sends only the file, and it
 * takes a browser to decode it. Also for images from before previews existed.
 * Resolves to whether it has one now; calls meanwhile get the same promise.
 */
export function ensureStill(item: BoardImage): Promise<boolean> {
  const { imageId } = item
  if (item.thumbId || item.videoUrl || !imageId) {
    return Promise.resolve(false)
  }
  const running = stillsInProgress.get(imageId)
  if (running) return running
  const attempts = stillAttempts.get(imageId) ?? 0
  if (attempts >= MAX_STILL_ATTEMPTS) return Promise.resolve(false)
  stillAttempts.set(imageId, attempts + 1)

  const making = makeStill(item)
    .catch(() => false)
    .finally(() => stillsInProgress.delete(imageId))
  stillsInProgress.set(imageId, making)
  return making
}

async function readVideoStill(item: BoardImage): Promise<Blob | null> {
  // Ask for the link first, so that waiting ones share one request.
  const finding = resolveOriginal(item, OWN_IMAGES)
  return whenStillSlotFree(async () => {
    const original = await finding
    const read = original && (await readVideo(original.src))
    return read ? read.preview : null
  })
}

async function readImageStill(item: BoardImage): Promise<Blob | null> {
  // The card shows the original meanwhile, so this is no extra download.
  const original = await resolveImageBlob(item.imageId, OWN_IMAGES)
  if (!original) return null
  const preview = await whenStillSlotFree(() =>
    createPreview(original, {
      width: item.naturalWidth,
      height: item.naturalHeight,
    })
  )
  // The original is light enough. That will not change, so stop asking.
  if (!preview) stillAttempts.set(item.imageId, MAX_STILL_ATTEMPTS)
  return preview
}

async function makeStill(item: BoardImage): Promise<boolean> {
  const preview = await (isVideo(item)
    ? readVideoStill(item)
    : readImageStill(item))
  if (!preview) return false

  const thumbId = nanoid()
  await saveMadeAssets([
    { imageId: thumbId, blob: preview, mime: preview.type },
  ])
  cacheImageUrl(thumbId, preview)
  store.actions.completeMedia(item.id, { thumbId })
  return true
}

async function saveMadeAssets(
  assets: Array<{ imageId: string; blob: Blob; mime: string }>
): Promise<void> {
  const engine = store.getSyncEngine()
  if (engine) await engine.enqueueAssets(assets)
  else {
    await saveImageBlobs(
      assets.map((asset) => ({ id: asset.imageId, blob: asset.blob }))
    )
  }
}

/* ------------------------------------------------------------------ */
/* Playing                                                            */
/* ------------------------------------------------------------------ */

export type PlaySource = {
  src: string
  /** Tells the player what an address without a file extension is. */
  type?: string
  /** The board's small copy instead of the original. */
  isClip?: true
}

/** Links work for six hours; ask again well before that. */
const LINK_MAX_AGE_MS = 5 * 60 * 60 * 1000
/** Cards that come into view together end up in one request. */
const LINK_BATCH_MS = 20

const links = new Map<
  string,
  { path: Promise<string | null>; askedAt: number }
>()
let linkBatch: Array<{
  assetId: string
  resolve: (path: string | null) => void
  reject: (reason: unknown) => void
}> = []

async function sendLinkBatch(): Promise<void> {
  const batch = linkBatch
  linkBatch = []
  for (let start = 0; start < batch.length; start += MAX_MEDIA_LINKS) {
    const part = batch.slice(start, start + MAX_MEDIA_LINKS)
    try {
      const { getMediaLinks } = await import("@/lib/server/assets")
      const paths = await getMediaLinks({
        data: { assetIds: part.map(({ assetId }) => assetId) },
      })
      part.forEach(({ resolve }, index) => resolve(paths[index] ?? null))
    } catch (error) {
      for (const { reject } of part) reject(error)
    }
  }
}

/** Link to a file of the user's own workspace, remembered while it works. */
function ownMediaLink(assetId: string): Promise<string | null> {
  const known = links.get(assetId)
  if (known && Date.now() - known.askedAt < LINK_MAX_AGE_MS) return known.path
  const path = new Promise<string | null>((resolve, reject) => {
    if (linkBatch.length === 0) {
      setTimeout(() => void sendLinkBatch(), LINK_BATCH_MS)
    }
    linkBatch.push({ assetId, resolve, reject })
  })
  const entry = { path, askedAt: Date.now() }
  links.set(assetId, entry)
  // The file may still be uploading from another device: ask again next time.
  const forget = () => {
    if (links.get(assetId) === entry) links.delete(assetId)
  }
  path.then((found) => {
    if (!found) forget()
  }, forget)
  return path
}

async function mediaLink(
  assetId: string,
  source: ImageSource,
  /** Id of the item the file is saved for, instead of played. */
  downloadFor?: string
): Promise<string | null> {
  if (source.kind === "link") return sharedAssetUrl(source.token, assetId)
  if (source.kind === "own" && !downloadFor) return ownMediaLink(assetId)
  const { getMediaLink } = await import("@/lib/server/assets")
  return getMediaLink({
    data: {
      assetId,
      downloadFor,
      ...(source.kind === "board" ? { boardId: source.boardId } : {}),
    },
  })
}

/**
 * Address of a stored video: this device's copy if it has one, else a stream,
 * which starts playing long before the whole file would have arrived.
 */
async function assetAddress(
  assetId: string,
  source: ImageSource
): Promise<string | null> {
  const cached = getCachedImageUrl(assetId)
  if (cached) return cached
  const local =
    source.kind === "own"
      ? await getImageBlob(assetId).catch(() => undefined)
      : undefined
  if (local) return cacheImageUrl(assetId, local)
  if (source.kind === "own" && !store.getSyncEngine()) return null
  return mediaLink(assetId, source).catch(() => null)
}

/** What the board plays: the clip, or the original while there is none. */
export async function resolveClip(
  item: BoardImage,
  source: ImageSource
): Promise<PlaySource | null> {
  if (item.videoUrl) return { src: item.videoUrl }
  const type = item.clipId || isGif(item) ? "video/mp4" : item.mime
  if (item.clipId) {
    const src = await assetAddress(item.clipId, source)
    if (src) return { src, type, isClip: true }
  }
  if (!isVideo(item)) return null
  return resolveOriginal(item, source)
}

/** Full resolution: from this device if it is here, else streamed. */
export async function resolveOriginal(
  item: BoardImage,
  source: ImageSource
): Promise<PlaySource | null> {
  if (item.videoUrl) return { src: item.videoUrl }
  const src = await assetAddress(item.imageId, source)
  return src ? { src, type: item.mime } : null
}

/** Save the original file. Large ones download from a link, not memory. */
export async function downloadVideoFile(
  item: BoardImage,
  source: ImageSource
): Promise<void> {
  const name = assetFileName(item.id, item.mime)
  const local =
    source.kind === "own"
      ? await getImageBlob(item.imageId).catch(() => undefined)
      : undefined
  if (local) {
    downloadBlob(local, name)
    return
  }
  const href = await mediaLink(item.imageId, source, item.id)
  if (!href) throw new Error("Original is not available")
  const link = document.createElement("a")
  link.href = href
  link.download = name
  link.click()
}
