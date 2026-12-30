/**
 * What the board looks like behind the cards. To add one: list it here, add
 * its `[data-board-theme]` colors in styles.css, and it shows up in the picker.
 */
export const BOARD_THEMES = [
  { id: "dots", label: "Dots", kind: "dots" },
  { id: "blue-mat", label: "Blue mat", kind: "mat" },
  { id: "blackboard", label: "Blackboard", kind: "mat" },
  { id: "soccer-field", label: "Soccer field", kind: "pitch" },
] as const satisfies ReadonlyArray<{
  id: string
  label: string
  /**
   * What is drawn. A mat has square grid lines, grain, and rulers; a pitch
   * has mown grass and the lines of a soccer field.
   */
  kind: "dots" | "mat" | "pitch"
}>

export type BoardTheme = (typeof BOARD_THEMES)[number]
export type BoardThemeId = BoardTheme["id"]

const DEFAULT_THEME = BOARD_THEMES[0]

/**
 * The choice is kept on this device only, like the board camera. It applies
 * to every board opened here, and people a board is shared with keep theirs.
 */
export const BOARD_THEME_KEY = "markx:board-theme"

/** Null until first read, and again after another tab changes it. */
let current: BoardTheme | null = null
const listeners = new Set<() => void>()

function findTheme(id: string | null): BoardTheme {
  // A newer version may have saved a theme that this one does not know.
  return BOARD_THEMES.find((theme) => theme.id === id) ?? DEFAULT_THEME
}

export function getBoardTheme(): BoardTheme {
  if (current) return current
  try {
    current = findTheme(localStorage.getItem(BOARD_THEME_KEY))
  } catch {
    current = DEFAULT_THEME
  }
  return current
}

export function getServerBoardTheme(): BoardTheme {
  return DEFAULT_THEME
}

export function setBoardTheme(id: BoardThemeId): void {
  current = findTheme(id)
  try {
    localStorage.setItem(BOARD_THEME_KEY, id)
  } catch {
    // Quota or private mode. It lasts until the page is closed.
  }
  for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent): void {
  // The key is null when the whole storage was cleared.
  if (event.key !== BOARD_THEME_KEY && event.key !== null) return
  current = null
  for (const listener of listeners) listener()
}

export function subscribeBoardTheme(listener: () => void): () => void {
  // Never removed, and adding it again does nothing: without it, a change made
  // while no board is open would leave the old theme in `current`.
  window.addEventListener("storage", onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
