/// <reference lib="webworker" />
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  UrlSource,
  WebMOutputFormat,
  getFirstEncodableVideoCodec,
} from "mediabunny"
import type { VideoCodec } from "mediabunny"

import { CLIP_MAX_SECONDS, clipBitrate, clipSize } from "./video"

/**
 * Makes the board's copy of a video or GIF: small, silent, and short, in a
 * format every browser plays. In a worker, so the canvas stays smooth while
 * it runs.
 */

/** A file on this device, or the address of one in the cloud. */
export type ClipFile = Blob | { url: string; type: string }
export type ClipRequest = { id: number; file: ClipFile }
export type ClipResult = { id: number; clip: Blob | null; error?: string }

const MAX_FRAME_RATE = 30
/** H.264 plays everywhere. The rest is for browsers that cannot encode it. */
const CODECS: VideoCodec[] = ["avc", "vp9", "vp8"]
/** Browsers show GIF frames with (almost) no delay for this long. */
const GIF_DEFAULT_DELAY_US = 100_000
const GIF_MIN_DELAY_US = 20_000

async function createOutput(size: { width: number; height: number }) {
  const quality = new Quality({ bitrate: clipBitrate(size) })
  const codec = await getFirstEncodableVideoCodec(CODECS, { ...size, quality })
  if (!codec) return null
  const target = new BufferTarget()
  const format =
    codec === "avc"
      ? new Mp4OutputFormat({ fastStart: "in-memory" })
      : new WebMOutputFormat()
  const output = new Output({ format, target })
  const toBlob = () =>
    target.buffer
      ? new Blob([target.buffer], {
          type: codec === "avc" ? "video/mp4" : "video/webm",
        })
      : null
  return { output, codec, quality, toBlob }
}

const MAX_READ_ATTEMPTS = 4
/** A clip that saves nothing is only another file to store. */
const MAX_CLIP_SHARE = 0.9

async function clipFromVideo(file: ClipFile): Promise<Blob | null> {
  // From an address, only the part that ends up in the clip is downloaded.
  const source =
    file instanceof Blob
      ? new BlobSource(file)
      : new UrlSource(file.url, {
          getRetryDelay: (attempts) =>
            attempts < MAX_READ_ATTEMPTS ? 2 ** attempts : null,
        })
  const input = new Input({ formats: ALL_FORMATS, source })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) return null
    const size = clipSize({
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
    })
    const created = await createOutput(size)
    if (!created) return null
    const { output, codec, quality, toBlob } = created

    const { averagePacketRate } = await track.computePacketStats(120)
    const conversion = await Conversion.init({
      input,
      output,
      trim: { start: 0, end: CLIP_MAX_SECONDS },
      video: (candidate) =>
        candidate.number > 1
          ? { discard: true }
          : {
              ...size,
              fit: "fill",
              codec,
              quality,
              forceTranscode: true,
              ...(averagePacketRate > MAX_FRAME_RATE + 1
                ? { frameRate: MAX_FRAME_RATE }
                : {}),
            },
      audio: { discard: true },
    })
    if (!conversion.isValid) return null
    await conversion.execute()
    const clip = toBlob()
    const originalSize = await source.getSize()
    return clip && clip.size < originalSize * MAX_CLIP_SHARE ? clip : null
  } finally {
    input.dispose()
  }
}

async function clipFromGif(file: Blob): Promise<Blob | null> {
  if (typeof ImageDecoder === "undefined") return null
  const decoder = new ImageDecoder({
    data: await file.arrayBuffer(),
    type: file.type,
  })
  try {
    // `completed` alone can resolve before the tracks are listed.
    await Promise.all([decoder.completed, decoder.tracks.ready])
    const track = decoder.tracks.selectedTrack
    // A still GIF is just an image.
    if (!track || track.frameCount < 2) return null

    const first = (await decoder.decode({ frameIndex: 0 })).image
    const size = clipSize({
      width: first.displayWidth,
      height: first.displayHeight,
    })
    first.close()
    const created = await createOutput(size)
    if (!created) return null
    const { output, codec, quality, toBlob } = created

    const canvas = new OffscreenCanvas(size.width, size.height)
    const context = canvas.getContext("2d", { alpha: false })
    if (!context) return null
    const source = new CanvasSource(canvas, { codec, quality })
    output.addVideoTrack(source)
    await output.start()

    let time = 0
    for (let index = 0; index < track.frameCount; index += 1) {
      if (time >= CLIP_MAX_SECONDS) break
      const { image } = await decoder.decode({ frameIndex: index })
      const delay = image.duration ?? 0
      const seconds = Math.min(
        (delay < GIF_MIN_DELAY_US ? GIF_DEFAULT_DELAY_US : delay) / 1_000_000,
        CLIP_MAX_SECONDS - time
      )
      // The clip has no transparency; cards are white behind their media.
      context.fillStyle = "white"
      context.fillRect(0, 0, size.width, size.height)
      context.drawImage(image, 0, 0, size.width, size.height)
      image.close()
      await source.add(time, seconds)
      time += seconds
    }
    await output.finalize()
    return toBlob()
  } finally {
    decoder.close()
  }
}

declare const self: DedicatedWorkerGlobalScope

self.onmessage = async ({ data }: MessageEvent<ClipRequest>) => {
  const { id, file } = data
  const making =
    file instanceof Blob && file.type === "image/gif"
      ? clipFromGif(file)
      : clipFromVideo(file)
  let error: string | undefined
  const clip = await making.catch((reason: unknown) => {
    error = String(reason)
    return null
  })
  self.postMessage({
    id,
    clip: clip && clip.size > 0 ? clip : null,
    error,
  } satisfies ClipResult)
}
