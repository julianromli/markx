import { useBoardTheme } from "@/hooks/use-board-theme"
import { BOARD_THEMES, setBoardTheme } from "@/lib/markx/board-theme"

/** Picks the board's background. The board changes right away. */
export function BackgroundChoices() {
  const current = useBoardTheme()
  return (
    <fieldset>
      <legend className="mb-2 text-sm leading-none font-medium">
        Background
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {BOARD_THEMES.map(({ id, label, mat }) => (
          <label
            key={id}
            className="relative flex flex-col gap-1.5 rounded-xl p-1.5 text-center text-xs font-medium text-ink/80 transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] ring-inset active:scale-[0.96] has-checked:bg-black/[0.06] has-checked:ring-2 has-checked:ring-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring hover-fine:hover:bg-black/[0.04]"
          >
            <input
              type="radio"
              name="board-background"
              value={id}
              checked={current.id === id}
              onChange={() => setBoardTheme(id)}
              className="absolute inset-0 z-10 cursor-pointer opacity-0"
            />
            <span
              aria-hidden
              data-board-theme={id}
              className="relative block h-16 overflow-hidden rounded-lg bg-canvas outline outline-1 -outline-offset-1 outline-black/10"
            >
              {mat ? <span className="markx-mat-surface" /> : null}
              <span
                className={mat ? "markx-mat-grid" : "markx-dot-grid"}
                style={{
                  scale: mat ? 0.35 : 0.7,
                  width: "300%",
                  height: "300%",
                }}
              />
            </span>
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
