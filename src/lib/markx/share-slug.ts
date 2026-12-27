/**
 * Rules for the custom part of a share link (`/s/<slug>`).
 *
 * Shared by the dialog (live cleanup while typing) and the server (the
 * authority), so both agree on what a valid link looks like.
 */
export const SHARE_SLUG_MIN = 3
export const SHARE_SLUG_MAX = 48

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isValidShareSlug(value: string): boolean {
  return (
    value.length >= SHARE_SLUG_MIN &&
    value.length <= SHARE_SLUG_MAX &&
    SLUG_PATTERN.test(value)
  )
}

/**
 * Clean up text while the user types. A trailing hyphen is kept, otherwise
 * "my-board" could not be typed one key at a time.
 */
export function cleanShareSlugInput(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, SHARE_SLUG_MAX)
}

/** Final form of a typed slug, also used to suggest one from a folder name. */
export function toShareSlug(value: string): string {
  return cleanShareSlugInput(value).replace(/-$/, "")
}
