import { DrizzleQueryError } from "drizzle-orm/errors"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import {
  SERVER_ERROR_MESSAGE,
  ServerError,
  errorText,
} from "@/lib/server-error"
import { startInstance } from "./start"

type Run = (input: { next: () => Promise<unknown> }) => Promise<unknown>

async function middleware() {
  const options = await startInstance.getOptions()
  const [safeErrors] = options.functionMiddleware ?? []
  return safeErrors?.options as unknown as { client: Run; server: Run }
}

const log = vi.spyOn(console, "error")
beforeEach(() => void log.mockReset().mockImplementation(() => {}))
afterEach(() => void log.mockReset())

it("keeps the query and its values from the browser and the logs", async () => {
  const { server } = await middleware()
  const error = new DrizzleQueryError(
    "select * from users where email = $1",
    ["someone@example.com"],
    new Error("connection terminated")
  )
  const failure = server({ next: () => Promise.reject(error) })
  await expect(failure).rejects.toThrow(new Error(SERVER_ERROR_MESSAGE))
  const logged = log.mock.calls.flat().join(" ")
  expect(logged).toContain("connection terminated")
  expect(logged).not.toMatch(/someone@|select/)
})

it("lets the server refuse with a status", async () => {
  const { server } = await middleware()
  const refusal = new Response("Unauthorized", { status: 401 })
  await expect(server({ next: () => Promise.reject(refusal) })).rejects.toBe(
    refusal
  )
})

it.each([
  [401, /signed out/],
  [429, /too many times/],
])("turns a %i into an error with a reason", async (status, text) => {
  const { client } = await middleware()
  const result = new Response("internal", { status })
  const error: unknown = await client({
    next: () => Promise.resolve({ result }),
  }).catch((reason: unknown) => reason)
  expect(error).toBeInstanceOf(ServerError)
  expect(errorText(error, "fallback")).toMatch(text)
})

it("passes files and missing files on", async () => {
  const { client } = await middleware()
  for (const status of [200, 404]) {
    const outcome = { result: new Response(null, { status }) }
    expect(await client({ next: () => Promise.resolve(outcome) })).toBe(outcome)
  }
})

it("shows a fallback for everything that is not a refusal", async () => {
  const { client } = await middleware()
  const failed = await client({
    next: () => Promise.reject(new Error(SERVER_ERROR_MESSAGE)),
  }).catch((reason: unknown) => reason)
  expect(failed).toBeInstanceOf(ServerError)
  expect(errorText(failed, "fallback")).toBe("fallback")
  expect(errorText(new Error("secret"), "fallback")).toBe("fallback")
})
