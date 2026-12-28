import { useSyncExternalStore } from "react"

import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ZOOM_PRESET_PERCENTS } from "@/lib/markx/geometry"
import { DEFAULT_ZOOM_PERCENT } from "@/lib/markx/zoom-store"
import type { ZoomStore } from "@/lib/markx/zoom-store"

/** Subscribes on its own, so zooming re-renders only this control. */
export function ZoomMenu({
  zoomStore,
  onZoomPreset,
  onZoomFit,
  triggerClassName,
  valueClassName,
  side,
}: {
  zoomStore: ZoomStore
  onZoomPreset: (percent: number) => void
  /** Leave out where a Fit button is next to the menu. */
  onZoomFit?: () => void
  triggerClassName: string
  valueClassName: string
  side?: "top" | "bottom"
}) {
  const zoomPercent = useSyncExternalStore(
    zoomStore.subscribe,
    zoomStore.get,
    () => DEFAULT_ZOOM_PERCENT
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Zoom ${zoomPercent}%`}
        className={triggerClassName}
      >
        <span className={valueClassName} suppressHydrationWarning>
          {zoomPercent}%
        </span>
        <CaretDownIcon className="size-[14px]" weight="bold" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align="end" className="min-w-[9.5rem]">
        <DropdownMenuRadioGroup
          value={
            (ZOOM_PRESET_PERCENTS as readonly number[]).includes(zoomPercent)
              ? String(zoomPercent)
              : undefined
          }
          onValueChange={(value) => {
            const percent = Number(value)
            if (Number.isFinite(percent)) onZoomPreset(percent)
          }}
        >
          {ZOOM_PRESET_PERCENTS.map((percent) => (
            <DropdownMenuRadioItem
              key={percent}
              value={String(percent)}
              className="tabular-nums"
            >
              {percent}%
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {onZoomFit ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onZoomFit()}>Fit</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
