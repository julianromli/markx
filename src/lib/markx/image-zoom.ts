type Size = { width: number; height: number }

/** Double-tap zoom for an ordinary image, relative to its size at rest. */
const TAP_ZOOM = 2.5
/** Always allow some zoom, even past the pixels of a small image. */
const MIN_MAX_ZOOM = 4

/**
 * Zoom limits for an image fitted (never upscaled) into `stage`.
 *
 * `max` reaches at least one image pixel per CSS pixel. `step` is where a
 * double-tap lands: a tall screenshot fills the width, so it can be read by
 * panning down, instead of stopping at a sliver. One narrower than the stage
 * stops at `max`, because stretching it further would only blur the text.
 */
export function viewerZoom(
  image: Size,
  stage: Size
): { max: number; step: number } {
  const scale = Math.min(
    1,
    stage.width / image.width,
    stage.height / image.height
  )
  if (!(scale > 0)) return { max: MIN_MAX_ZOOM, step: TAP_ZOOM }
  const max = Math.max(MIN_MAX_ZOOM, 1 / scale)
  const fillWidth = stage.width / (image.width * scale)
  return { max, step: Math.min(max, Math.max(TAP_ZOOM, fillWidth)) }
}
