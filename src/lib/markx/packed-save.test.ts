// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  MAX_PACKED_JSON_BYTES,
  packSave,
  unpackSave,
} from "@/lib/markx/packed-save"

const input = { state: { name: "Desain 🎨 “é”" }, baseVersion: 4 }

function gzipped(content: Blob): Promise<Blob> {
  const stream = content.stream().pipeThrough(new CompressionStream("gzip"))
  return new Response(stream).blob()
}

afterEach(() => vi.unstubAllGlobals())

describe("packSave", () => {
  it("packs a save that unpacks to the same input", async () => {
    const packed = await packSave(input)
    expect(await unpackSave(packed!)).toEqual(input)
  })

  it("does not pack while the page is closing", async () => {
    vi.stubGlobal("document", { visibilityState: "hidden" })
    expect(await packSave(input)).toBeNull()
  })

  it("does not pack in a browser that cannot compress", async () => {
    vi.stubGlobal("CompressionStream", undefined)
    expect(await packSave(input)).toBeNull()
  })
})

describe("unpackSave", () => {
  it("stops at a small file that unpacks to too much", async () => {
    const data = new FormData()
    const zeros = new Blob([new Uint8Array(MAX_PACKED_JSON_BYTES + 1)])
    data.set("save", await gzipped(zeros))
    await expect(unpackSave(data)).rejects.toThrow("too large")
  })

  it("refuses a request without a file", async () => {
    await expect(unpackSave(new FormData())).rejects.toThrow("missing")
  })
})
