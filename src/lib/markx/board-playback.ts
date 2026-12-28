/**
 * Which videos on the board have a player. Players are only created on hover
 * (or selection, on touch) and stay for a while after, so returning to one
 * continues at once. The oldest makes room: each holds a decoder, and phones
 * have few of those.
 */
const MAX_PLAYERS = 3
const MAX_PLAYERS_TOUCH = 1

type Release = () => void

/** In order of last use, oldest first. */
const players = new Map<string, Release>()
/** Seconds into each video, for when its player had to go. */
const positions = new Map<string, number>()
const MAX_POSITIONS = 200

export function claimPlayer(id: string, release: Release, touch: boolean) {
  players.delete(id)
  players.set(id, release)
  const max = touch ? MAX_PLAYERS_TOUCH : MAX_PLAYERS
  for (const [other, releaseOther] of [...players]) {
    if (players.size <= max) return
    players.delete(other)
    releaseOther()
  }
}

export function dropPlayer(id: string): void {
  players.delete(id)
}

export function savePosition(id: string, seconds: number): void {
  positions.delete(id)
  positions.set(id, seconds)
  if (positions.size > MAX_POSITIONS) {
    const oldest = positions.keys().next().value
    if (oldest !== undefined) positions.delete(oldest)
  }
}

export function savedPosition(id: string): number {
  return positions.get(id) ?? 0
}
