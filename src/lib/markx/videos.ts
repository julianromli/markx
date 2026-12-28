import { nanoid } from "nanoid"

import { assetFileName } from "./asset-file-name"
import { MAX_VIDEO_BYTES } from "./image-limits"
import { cacheImageUrl, getCachedImageUrl, sharedAssetUrl } from "./image-urls"
import {
  createGifStill,
  createStillPreview,
  downloadBlob,
  resolvePreview,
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
    const loaded = once(video, "loadeddata")
    video.src = url
    // iOS loads no frames until it is asked to.
    video.load()
    await loaded
    const { videoWidth, videoHeight, duration } = video
    if (!videoWidth || !videoHeight) return null

    let preview: Blob | null = null
    try {
      // The first frame, so that playing continues from the still.
      await seek(video, 0.001)
      if (isDark(video) && duration > POSTER_FALLBACK_S * 2) {
        await seek(video, POSTER_FALLBACK_S)
      }
      preview = await createStillPreview(video, {
        width: videoWidth,
        height: videoHeight,
      })
    } catch {
      // Without a still, the card is plain until it plays.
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
  if (!item.thumbId && file && isGif(item)) {
    const still = await createGifStill(file, {
      width: item.naturalWidth,
      height: item.naturalHeight,
    }).catch(() => null)
    if (still) {
      patch.thumbId = nanoid()
      assets.push({ imageId: patch.thumbId, blob: still, mime: still.type })
      cacheImageUrl(patch.thumbId, still)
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
let stillQueue: Promise<unknown> = Promise.resolve()

/**
 * Give an uploaded video of the user's own workspace its still, if it has
 * none. An AI app sends only the file, and it takes a browser to decode it.
 */
export async function ensureStill(item: BoardImage): Promise<void> {
  const { imageId } = item
  if (item.thumbId || item.videoUrl || !imageId || !isVideo(item)) return
  const attempts = stillAttempts.get(imageId) ?? 0
  if (attempts >= MAX_STILL_ATTEMPTS) return
  // Until this one is over, the card must not start another.
  stillAttempts.set(imageId, MAX_STILL_ATTEMPTS)

  // One at a time, as each loads the start of a video.
  const reading = stillQueue.then(async () => {
    const original = await resolveOriginal(item, { kind: "own" })
    return original && readVideo(original.src)
  })
  stillQueue = reading.catch(() => undefined)
  const preview = (await reading.catch(() => null))?.preview
  if (!preview) {
    stillAttempts.set(imageId, attempts + 1)
    return
  }

  const thumbId = nanoid()
  await saveMadeAssets([
    { imageId: thumbId, blob: preview, mime: preview.type },
  ])
  cacheImageUrl(thumbId, preview)
  store.actions.completeMedia(item.id, { thumbId })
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

async function mediaLink(
  assetId: string,
  source: ImageSource,
  /** Id of the item the file is saved for, instead of played. */
  downloadFor?: string
): Promise<string | null> {
  if (source.kind === "link") return sharedAssetUrl(source.token, assetId)
  const { getMediaLink } = await import("@/lib/server/assets")
  return getMediaLink({
    data: {
      assetId,
      downloadFor,
      ...(source.kind === "board" ? { boardId: source.boardId } : {}),
    },
  })
}

/** What the board plays: the clip, or the original while there is none. */
export async function resolveClip(
  item: BoardImage,
  source: ImageSource
): Promise<PlaySource | null> {
  if (item.videoUrl) return { src: item.videoUrl }
  const type = item.clipId || isGif(item) ? "video/mp4" : item.mime
  if (item.clipId) {
    if (source.kind === "link") {
      return {
        src: sharedAssetUrl(source.token, item.clipId),
        type,
        isClip: true,
      }
    }
    const clip = await resolvePreview([item.clipId], source)
    if (clip) return { src: clip.url, type, isClip: true }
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
  const cached = getCachedImageUrl(item.imageId)
  if (cached) return { src: cached, type: item.mime }
  const local =
    source.kind === "own"
      ? await getImageBlob(item.imageId).catch(() => undefined)
      : undefined
  if (local) {
    return { src: cacheImageUrl(item.imageId, local), type: item.mime }
  }
  if (source.kind === "own" && !store.getSyncEngine()) return null
  const src = await mediaLink(item.imageId, source).catch(() => null)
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
