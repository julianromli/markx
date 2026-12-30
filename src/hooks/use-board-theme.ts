import { useSyncExternalStore } from "react"

import {
  getBoardTheme,
  getServerBoardTheme,
  subscribeBoardTheme,
} from "@/lib/markx/board-theme"

export function useBoardTheme() {
  return useSyncExternalStore(
    subscribeBoardTheme,
    getBoardTheme,
    getServerBoardTheme
  )
}
