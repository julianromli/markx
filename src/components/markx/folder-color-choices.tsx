import { FOLDER_IMAGES } from "./folder-colors"

import type { FolderColor } from "@/lib/markx/types"

export function FolderColorChoices({
  selected,
  onSelect,
}: {
  selected: FolderColor
  onSelect: (color: FolderColor) => void
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm leading-none font-medium">Color</legend>
      <div className="grid grid-cols-7 gap-1">
        {(Object.keys(FOLDER_IMAGES) as FolderColor[]).map((color) => (
          <label
            key={color}
            title={color}
            className="relative flex h-12 items-center justify-center rounded-lg transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] ring-inset active:scale-[0.96] has-checked:bg-black/[0.06] has-checked:ring-2 has-checked:ring-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring hover-fine:hover:bg-black/[0.04]"
          >
            <input
              type="radio"
              name="folder-color"
              value={color}
              aria-label={color}
              checked={selected === color}
              onChange={() => onSelect(color)}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            <img
              src={FOLDER_IMAGES[color]}
              alt=""
              width={34}
              height={34}
              draggable={false}
            />
          </label>
        ))}
      </div>
    </fieldset>
  )
}
