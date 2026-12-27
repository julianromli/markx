import { createContext } from "react"

/**
 * Token of the shared board being viewed, or null on the user's own board.
 * Images read their bytes through the share link when it is set.
 */
export const ShareTokenContext = createContext<string | null>(null)
