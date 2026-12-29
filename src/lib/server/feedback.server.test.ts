import { drizzle } from "drizzle-orm/pg-proxy"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  cleanupSolvedScreenshotsIfDue,
  saveFeedbackForUser,
} from "@/lib/server/feedback.server"

type Fake = { db?: unknown; env: Record<string, string> }
const fake = vi.hoisted((): Fake => ({ env: {} }))
vi.mock("@/lib/db/client", () => ({
  withDb: (run: (connection: unknown) => unknown) => run({ db: fake.db }),
}))
vi.mock("cloudflare:workers", () => ({ env: fake.env }))

const queries: string[] = []
const updated: unknown[][] = []
let rows: unknown[][] = []
let dbDown = false
const requests: Request[] = []
let answer: (request: Request) => Response

beforeEach(() => {
  queries.length = 0
  updated.length = 0
  requests.length = 0
  rows = []
  dbDown = false
  answer = () => new Response(null, { status: 204 })
  Object.assign(fake.env, {
    FEEDBACK_STORAGE_URL:
      "https://br-x.storage.c-1.us-east-2.aws.test/feedback",
    FEEDBACK_STORAGE_KEY_NAME: "THE_KEY",
    THE_KEY: "id:secret",
  })
  fake.db = drizzle((sql, params) => {
    if (dbDown) return Promise.reject(new Error("down"))
    queries.push(sql)
    if (sql.startsWith("update")) updated.push(params)
    return Promise.resolve({ rows: sql.startsWith("select") ? rows : [] })
  })
  vi.stubGlobal("fetch", (request: Request) => {
    requests.push(request)
    return Promise.resolve(answer(request))
  })
})
afterEach(() => vi.unstubAllGlobals())

const user = { id: "user", email: "person@example.com" }
const screenshot = new File(["png"], "a.png", { type: "image/png" })
const save = (file?: File) =>
  saveFeedbackForUser(
    user,
    { type: "bug", message: "hi", screenshot: file },
    undefined
  )

describe("saveFeedbackForUser", () => {
  it("stores the screenshot with a signed request, then the row", async () => {
    await save(screenshot)
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe("PUT")
    expect(requests[0].url).toMatch(/\.test\/feedback\/[\w-]{21}\.png$/)
    expect(requests[0].headers.get("content-type")).toBe("image/png")
    expect(requests[0].headers.get("authorization")).toMatch(
      /Credential=id\/\d+\/us-east-2\/s3\//
    )
    expect(queries).toHaveLength(1)
  })

  it("needs no storage without a screenshot", async () => {
    delete fake.env.THE_KEY
    await save()
    expect(requests).toEqual([])
    expect(queries).toHaveLength(1)
  })

  it("saves nothing when the upload is refused", async () => {
    answer = () => new Response("AccessDenied", { status: 403 })
    await expect(save(screenshot)).rejects.toThrow("403 AccessDenied")
    expect(queries).toEqual([])
  })

  it("removes the screenshot again when the row cannot be saved", async () => {
    dbDown = true
    await expect(save(screenshot)).rejects.toThrow()
    expect(requests.map((request) => request.method)).toEqual(["PUT", "DELETE"])
    expect(requests[1].url).toBe(requests[0].url)
  })
})

describe("cleanupSolvedScreenshotsIfDue", () => {
  const sunday = new Date("2026-12-27T03:00:00Z")

  it("leaves the database asleep on other days", async () => {
    await cleanupSolvedScreenshotsIfDue(new Date("2026-12-28T03:00:00Z"))
    expect(queries).toEqual([])
  })

  it("keeps the key of a screenshot it could not delete", async () => {
    rows = [
      ["a", "a.png"],
      ["b", "b.png"],
    ]
    answer = (request) =>
      new Response(null, { status: request.url.endsWith("a.png") ? 403 : 204 })
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    await cleanupSolvedScreenshotsIfDue(sunday)
    expect(requests).toHaveLength(2)
    expect(updated).toEqual([[null, "b"]])
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
  })
})
