import { useLayoutEffect } from "react"
import type { RefObject } from "react"

import { BOTTOM_CHROME_VAR } from "@/components/markx/floating-surface"

/** Mounted bars in mount order. The last one is on top and sets the offset. */
const reservations = new Map<HTMLElement, number>()

function applyReservation(): void {
  const { style } = document.documentElement
  const height = [...reservations.values()].at(-1)
  if (height === undefined) style.removeProperty(BOTTOM_CHROME_VAR)
  else style.setProperty(BOTTOM_CHROME_VAR, `${height}px`)
}

/**
 * Reserve a bottom bar's space while it is mounted, so toasts stack above
 * it. Bars can overlap (the image viewer opens over the Selection toolbar)
 * and unmount in any order.
 */
export function useReserveBottomChrome(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar) return
    const update = () => {
      const top = bar.getBoundingClientRect().top
      reservations.set(bar, Math.max(0, window.innerHeight - top + 8))
      applyReservation()
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(bar)
    window.addEventListener("resize", update)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", update)
      reservations.delete(bar)
      applyReservation()
    }
  }, [ref])
}
