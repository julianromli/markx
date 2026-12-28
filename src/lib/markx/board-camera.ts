import type { Camera } from "@/lib/markx/geometry"
import { MAX_ZOOM, MIN_ZOOM } from "@/lib/markx/geometry"

/**
 * Where each board was last left, on this device only. It is not synced:
 * screens differ between devices, and every pan would be a write.
 */
export const BOARD_CAMERAS_KEY = "markx:board-cameras"

/** Oldest boards are forgotten past this, so deleted folders do not pile up. */
const MAX_BOARDS = 200

function isCamera(value: unknown): value is Camera {
  if (typeof value !== "object" || value === null) return false
  const { x, y, zoom } = value as Partial<Camera>
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    typeof zoom === "number" &&
    zoom >= MIN_ZOOM &&
    zoom <= MAX_ZOOM
  )
}

/** Least recently saved first. */
function readAll(): Map<string, unknown> {
  try {
    const entries: unknown = JSON.parse(
      localStorage.getItem(BOARD_CAMERAS_KEY) ?? "[]"
    )
    return new Map(entries as Array<[string, unknown]>)
  } catch {
    // Storage is blocked or the value is damaged: start over.
    return new Map()
  }
}

export function readBoardCamera(boardKey: string): Camera | null {
  const camera = readAll().get(boardKey)
  return isCamera(camera) ? camera : null
}

export function saveBoardCamera(
  boardKey: string,
  { x, y, zoom }: Camera
): void {
  const cameras = readAll()
  cameras.delete(boardKey)
  cameras.set(boardKey, { x, y, zoom })
  try {
    localStorage.setItem(
      BOARD_CAMERAS_KEY,
      JSON.stringify([...cameras].slice(-MAX_BOARDS))
    )
  } catch {
    // Quota or private mode. The board opens at its default next time.
  }
}
