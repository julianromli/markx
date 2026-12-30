import { memo, useMemo, useState } from "react"
import type { FocusEvent, ReactNode } from "react"

import { cn } from "@/lib/utils"
import { getBoardItemRect } from "@/lib/markx/geometry"
import type { BoardItemModel } from "@/lib/markx/geometry"

type BoardItemProps = {
  item: BoardItemModel
  selected: boolean
  dragging: boolean
  /** Dragged over the trash: shrink and fade. */
  armed: boolean
  leaving: boolean
  /** Pressing it does nothing, so it is a group rather than a button. */
  passive: boolean
  animateIn: boolean
  tabStop: boolean
  /** Card content exists; false until the item first comes near the view. */
  mounted: boolean
  /** Near the view. Hidden content keeps its state but is not painted. */
  visible: boolean
  /** Seen from far away on a large board: a simple card is enough. */
  simple: boolean
  renderItem: (
    item: BoardItemModel,
    selected: boolean,
    dragging: boolean,
    simple: boolean
  ) => ReactNode
  getItemLabel?: (item: BoardItemModel) => string
  /** Registers the wrapper so drags can move it without rendering. */
  register: (id: string, element: HTMLElement | null) => void
  onFocusItem: (id: string) => void
  onBlurItem: (event: FocusEvent) => void
}

/**
 * Memoized: a board change renders only the items it touches.
 *
 * Items are placed with left/top on purpose. A transform per item gives the
 * browser one compositing node per item, and with a thousand of them it spends
 * ~20ms per frame grouping them into layers. Only a dragged item gets a
 * transform, written by the board while the drag lasts.
 */
export const BoardItem = memo(function BoardItem({
  item,
  selected,
  dragging,
  armed,
  leaving,
  passive,
  animateIn,
  tabStop,
  mounted,
  visible,
  simple,
  renderItem,
  getItemLabel,
  register,
  onFocusItem,
  onBlurItem,
}: BoardItemProps) {
  const { id } = item
  const label = useMemo(() => getItemLabel?.(item), [getItemLabel, item])
  const ref = useMemo(
    () => (element: HTMLElement | null) => register(id, element),
    [id, register]
  )
  // Fixed at mount: culling can render a new item twice before it is painted,
  // and dropping the class in between would skip the entrance animation.
  const [entering] = useState(animateIn)
  // Once in full detail, a card stays that way until it unmounts.
  const [detailed, setDetailed] = useState(!simple)
  if (!simple && !detailed) setDetailed(true)
  const shown = mounted && visible
  // Without painted content the wrapper needs a size of its own, both for the
  // placeholder and for focus outlines and scroll-into-view.
  const size = shown ? null : getBoardItemRect(item)

  return (
    <div
      ref={ref}
      data-board-item={id}
      // A button would hide the controls inside it from screen readers.
      role={passive ? "group" : "button"}
      tabIndex={!leaving && tabStop ? 0 : -1}
      data-leaving={leaving ? "" : undefined}
      aria-label={label}
      aria-pressed={passive ? undefined : selected}
      onBlur={onBlurItem}
      onFocus={() => onFocusItem(id)}
      className={cn(
        "absolute origin-top-left rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-board-outline",
        entering && "board-item-in",
        leaving && "pointer-events-none",
        !mounted && visible && "rounded-[25px] bg-black/[0.04]"
      )}
      style={{
        left: item.data.x,
        top: item.data.y,
        zIndex: item.data.z,
        width: size?.width,
        height: size?.height,
        contentVisibility: shown ? undefined : "hidden",
      }}
    >
      {mounted ? (
        <div
          className={cn(
            !leaving &&
              "origin-center transition-[opacity,transform] duration-150 ease-[var(--ease-out-strong)] motion-reduce:transition-opacity",
            armed && "scale-90 opacity-50",
            leaving && "board-item-out"
          )}
        >
          {renderItem(item, selected, dragging, simple && !detailed)}
        </div>
      ) : null}
    </div>
  )
})
