import { render } from "@testing-library/react"
import { useRef } from "react"
import { beforeAll, describe, expect, it, vi } from "vitest"

import { useReserveBottomChrome } from "./use-reserve-bottom-chrome"
import { BOTTOM_CHROME_VAR } from "@/components/markx/floating-surface"

function Bar({ top }: { top: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useReserveBottomChrome(ref)
  return <div ref={ref} data-top={top} />
}

const reserved = () =>
  document.documentElement.style.getPropertyValue(BOTTOM_CHROME_VAR)

describe("useReserveBottomChrome", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        return new DOMRect(0, Number(this.getAttribute("data-top")))
      }
    )
    window.innerHeight = 800
  })

  it("keeps the top bar's space whichever bar unmounts first", () => {
    const lower = render(<Bar top={740} />)
    const upper = render(<Bar top={700} />)
    expect(reserved()).toBe("108px")
    lower.unmount()
    expect(reserved()).toBe("108px")
    upper.unmount()
    expect(reserved()).toBe("")
  })

  it("falls back to the lower bar when the top one closes", () => {
    const lower = render(<Bar top={740} />)
    const upper = render(<Bar top={700} />)
    upper.unmount()
    expect(reserved()).toBe("68px")
    lower.unmount()
  })
})
