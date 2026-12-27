import { useLayoutEffect } from "react"
import type { RefObject } from "react"

import { BOTTOM_CHROME_VAR } from "@/components/markx/floating-surface"

/**
 * Reserve a bottom bar's space while it is mounted, so toasts stack above
 * it. Bars can overlap (the image viewer opens over the Selection toolbar):
 * the previous reservation comes back on unmount.
 */
export function useReserveBottomChrome(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const bar = ref.current
    if (!bar) return
    const root = document.documentElement
    const previous = root.style.getPropertyValue(BOTTOM_CHROME_VAR)
    const update = () => {
      const top = bar.getBoundingClientRect().top
      root.style.setProperty(
        BOTTOM_CHROME_VAR,
        `${Math.max(0, window.innerHeight - top + 8)}px`
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(bar)
    window.addEventListener("resize", update)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", update)
      if (previous) root.style.setProperty(BOTTOM_CHROME_VAR, previous)
      else root.style.removeProperty(BOTTOM_CHROME_VAR)
    }
  }, [ref])
}
