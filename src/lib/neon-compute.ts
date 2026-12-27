/**
 * Neon Launch autosuspend is 5 minutes with no connections. Any poll at
 * or below this interval keeps compute active for the whole time a tab
 * stays open and burns CU-hours.
 */
export const NEON_AUTOSUSPEND_MS = 5 * 60 * 1000

/**
 * Poll interval for session and workspace version checks, which also only run
 * while someone uses the tab (see `startActivePoll`). A poll usually finds the
 * 15-minute JWT expired, and renewing it wakes the compute for
 * {@link NEON_AUTOSUSPEND_MS}, so this stays several times longer.
 */
export const NEON_IDLE_POLL_MS = 30 * 60 * 1000
