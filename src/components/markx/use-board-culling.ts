import { useCallback, useEffect, useRef, useState } from "react"
import type { RefObject } from "react"

import {
  CULL_MIN_ITEMS,
  cullItems,
  cullRegion,
  isFarZoom,
  regionCovers,
  viewRect,
} from "@/lib/markx/culling"
import type { CullState, Offset } from "@/lib/markx/culling"
import type { BoardItemModel, Camera, Rect } from "@/lib/markx/geometry"

const NOTHING: CullState = {
  visible: new Set(),
  mounted: new Set(),
  detailed: new Set(),
}

/** Everything a small board rendered: all of it mounted in full. */
const rendered = (ids: ReadonlySet<string>): CullState => ({
  visible: ids,
  mounted: ids,
  detailed: ids,
})

/**
 * Drives {@link cullItems} from the board's camera. `updateCulling` is cheap
 * enough to call every frame: it returns early until the view leaves the
 * region computed last time, so React only renders when cards enter or leave.
 *
 * Returns `cull: null` when the board is small enough to render in full.
 */
export function useBoardCulling({
  itemCount,
  cameraRef,
  sizeRef,
  itemsRef,
  offsetsRef,
}: {
  itemCount: number
  cameraRef: RefObject<Camera>
  sizeRef: RefObject<{ width: number; height: number }>
  itemsRef: RefObject<readonly BoardItemModel[]>
  offsetsRef: RefObject<ReadonlyMap<string, Offset>>
}) {
  // A large board starts empty: the first pass runs before the first paint.
  const [cull, setCull] = useState<CullState | null>(() =>
    itemsRef.current.length > CULL_MIN_ITEMS ? NOTHING : null
  )
  const stateRef = useRef(cull)
  const regionRef = useRef<Rect | null>(null)
  const knownIdsRef = useRef<ReadonlySet<string>>(new Set())
  const frameRef = useRef<number | null>(null)
  const farRef = useRef(false)

  const updateCulling = useCallback(
    (force = false) => {
      const items = itemsRef.current
      const commit = (next: CullState | null) => {
        if (next === stateRef.current) return
        stateRef.current = next
        setCull(next)
      }
      if (items.length <= CULL_MIN_ITEMS) {
        regionRef.current = null
        if (force) knownIdsRef.current = new Set(items.map((item) => item.id))
        commit(null)
        return
      }

      const view = viewRect(cameraRef.current, sizeRef.current)
      const region = regionRef.current
      const far = isFarZoom(cameraRef.current.zoom, farRef.current)
      const detailChanged = far !== farRef.current
      farRef.current = far
      if (!force && !detailChanged && region && regionCovers(region, view))
        return
      const nextRegion = cullRegion(view)
      regionRef.current = nextRegion

      const { state, pending } = cullItems({
        items,
        view,
        region: nextRegion,
        // Crossing the threshold: everything rendered so far is mounted.
        previous: stateRef.current ?? rendered(knownIdsRef.current),
        far,
        offsets: offsetsRef.current,
      })
      commit(state)

      if (frameRef.current != null) cancelAnimationFrame(frameRef.current)
      frameRef.current = pending
        ? requestAnimationFrame(() => {
            frameRef.current = null
            updateCulling(true)
          })
        : null
    },
    [cameraRef, itemsRef, offsetsRef, sizeRef]
  )

  useEffect(
    () => () => {
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    },
    []
  )

  // The board just grew past the limit (often from empty, when the workspace
  // loads). The first pass runs after this render, so until then only cards
  // that were already on the board count as mounted.
  const effective =
    cull === null && itemCount > CULL_MIN_ITEMS
      ? rendered(knownIdsRef.current)
      : cull

  return { cull: effective, updateCulling }
}
