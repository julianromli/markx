import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start"

import {
  SERVER_ERROR_MESSAGE,
  ServerError,
  refusalFor,
} from "@/lib/server-error"
import { loggableError } from "@/lib/server/log-error"

/**
 * Runs around every server function. TanStack Start sends the message of any
 * error to the browser, so the server logs it and sends a general one instead.
 *
 * A `Response` that a server function throws would arrive in the browser as
 * if it were the result, so refusals become errors again there.
 */
const safeErrors = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    try {
      const outcome = await next()
      const { result } = outcome as { result?: unknown }
      const refusal = result instanceof Response ? refusalFor(result) : null
      if (refusal) throw refusal
      return outcome
    } catch (error) {
      if (error instanceof Error && error.message === SERVER_ERROR_MESSAGE) {
        throw new ServerError()
      }
      throw error
    }
  })
  .server(async ({ next }) => {
    try {
      return await next()
    } catch (error) {
      // Deliberate answers, such as 401 and 429.
      if (error instanceof Response) throw error
      console.error("[markx server] request failed", loggableError(error))
      throw new Error(SERVER_ERROR_MESSAGE)
    }
  })

// The default protection only applies while there is no `start.ts`.
const csrfProtection = createCsrfMiddleware({
  filter: ({ handlerType }) => handlerType === "serverFn",
})

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfProtection],
  functionMiddleware: [safeErrors],
}))
