/**
 * An autosave sends the whole workspace, and browsers never compress what they
 * send. Packing it as gzipped JSON makes it several times smaller.
 */

const FIELD = "save"
/** Once unpacked, it has to fit in a Worker's memory. Bigger ones go as is. */
export const MAX_PACKED_JSON_BYTES = 32 * 1024 * 1024

/** The input as gzipped JSON, or null when it has to be sent as is. */
export async function packSave(input: object): Promise<FormData | null> {
  // A page that is closing may not live until the compression is done.
  if (typeof CompressionStream === "undefined" || isHidden()) return null
  const json = new Blob([JSON.stringify(input)])
  if (json.size > MAX_PACKED_JSON_BYTES) return null
  const gzipped = json.stream().pipeThrough(new CompressionStream("gzip"))
  const data = new FormData()
  data.set(FIELD, await new Response(gzipped).blob())
  return data
}

function isHidden(): boolean {
  return (
    typeof document !== "undefined" && document.visibilityState !== "visible"
  )
}

/** What {@link packSave} packed. Untrusted: validate the result. */
export async function unpackSave(data: FormData): Promise<unknown> {
  const file = data.get(FIELD)
  if (!(file instanceof Blob)) throw new Error("The save is missing")
  let size = 0
  // A small file can unpack to gigabytes, so stop while it is still small.
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength
      if (size > MAX_PACKED_JSON_BYTES) throw new Error("The save is too large")
      controller.enqueue(chunk)
    },
  })
  const json = file
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(limit)
  return new Response(json).json()
}
