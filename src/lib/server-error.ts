/**
 * What the browser learns about a failed server function. Never the original
 * message: a database error carries its query and the values in it.
 */
export const SERVER_ERROR_MESSAGE =
  "Something went wrong. Please try again in a moment."

/** A failure the server answered with. The message is safe to show. */
export class ServerError extends Error {
  constructor(
    message: string = SERVER_ERROR_MESSAGE,
    /** The server turned the request down, and the message says why. */
    readonly refused = false
  ) {
    super(message)
    this.name = "ServerError"
  }
}

/** The 401 and 429 that server functions throw; null for other responses. */
export function refusalFor(response: Response): ServerError | null {
  if (response.status === 401) {
    return new ServerError("You're signed out. Sign in and try again.", true)
  }
  if (response.status === 429) {
    return new ServerError(
      "You've done this too many times. Wait a few minutes and try again.",
      true
    )
  }
  return null
}

/** Text for the user: why the server refused, or else what did not work. */
export function errorText(error: unknown, fallback: string): string {
  return error instanceof ServerError && error.refused
    ? error.message
    : fallback
}
