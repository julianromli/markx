import { folderImage } from "./folder-colors"

import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork"
import type { FolderColor } from "@/lib/markx/types"
import { cn } from "@/lib/utils"

type FolderIconProps = {
  name: string
  color?: FolderColor
  /** What the folder holds, e.g. "3 bookmarks, 1 note". */
  contents: string
  selected?: boolean
  /** Show a small "shared" badge at the folder's top-right corner. */
  shared?: boolean
  className?: string
}

export function FolderIcon({
  name,
  color,
  contents,
  selected,
  shared,
  className,
}: FolderIconProps) {
  return (
    <div
      className={cn(
        "flex w-[200px] flex-col items-center px-3.5 pt-3 pb-3.5 transition-transform duration-150 ease-[var(--ease-out-strong)] active:scale-[0.96]",
        className
      )}
    >
      <div
        className={cn(
          "relative size-[92px] transition-transform duration-150 ease-[var(--ease-out-strong)]",
          selected && "scale-95"
        )}
      >
        <img
          src={folderImage(color)}
          alt=""
          className="size-full"
          width={92}
          height={92}
          draggable={false}
        />
        {shared ? (
          <span
            aria-label="Shared board"
            className="absolute -top-1 -right-1 flex size-6 items-center justify-center rounded-full bg-white shadow-sm outline outline-1 outline-black/10"
          >
            <ShareNetworkIcon className="size-3.5 text-ink" weight="fill" />
          </span>
        ) : null}
      </div>
      <div className="mt-2 w-full px-1 text-center [text-shadow:var(--board-ink-shadow)]">
        <p className="truncate text-[20px] leading-7 font-semibold tracking-[-0.02em] text-balance text-board-ink">
          {name}
        </p>
        {/* axe's label-in-name check joins visible text without spaces;
            a real space keeps "Name 3 bookmarks" readable as words. */}{" "}
        <p className="mt-0.5 text-[16px] leading-[1.05] text-board-ink-muted tabular-nums">
          {contents}
        </p>
      </div>
    </div>
  )
}
