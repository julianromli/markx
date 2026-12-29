import type { ReactNode } from "react"
import { toast } from "sonner"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * Uses `aria-disabled` rather than `disabled` when unavailable: a truly disabled
 * button emits no pointer events, so the tooltip explaining *why* would never
 * open. The click handler is gated instead.
 */
export function ToolButton({
  label,
  icon,
  reason,
  onClick,
}: {
  label: string
  icon: ReactNode
  /** Why this action can't run, or null when it can. */
  reason?: string | null
  onClick?: () => void
}) {
  const unavailable = reason != null

  const button = (
    <button
      type="button"
      aria-disabled={unavailable || undefined}
      // Tooltips don't open on touch, so a tap on an unavailable tool falls back
      // to a toast carrying the same reason.
      onClick={unavailable ? () => toast(reason) : onClick}
      className={cn(
        "mb-0.5 flex w-full flex-col items-center gap-1 rounded-xl px-1 py-3 text-[11px] text-ink-muted transition-[transform,background-color,box-shadow] duration-150 ease-[var(--ease-out-strong)] md:mb-0.5 md:w-[56px] md:gap-0.5 md:py-1.5 md:text-[10px]",
        unavailable
          ? "cursor-not-allowed opacity-45"
          : "hover:bg-black/5 active:scale-[0.96]"
      )}
    >
      <span className="flex size-8 items-center justify-center drop-shadow-[0_1px_1px_rgba(51,61,78,0.2)] md:size-7">
        {icon}
      </span>
      {label}
    </button>
  )

  if (!unavailable) return button

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="right">{reason}</TooltipContent>
    </Tooltip>
  )
}
