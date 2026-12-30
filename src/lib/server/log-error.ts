/**
 * An error as it may appear in the logs. Drizzle puts the query and its values
 * (emails, notes, share links) in the message, so only its cause is kept.
 */
export function loggableError(error: unknown): unknown {
  if (!(error instanceof Error) || !("query" in error)) return error
  const { cause } = error
  if (!(cause instanceof Error)) return "Database query failed"
  const code = "code" in cause ? ` (${String(cause.code)})` : ""
  return `Database query failed: ${cause.message}${code}`
}
