import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { installOutdatedReload, keepPageDuring } from "./outdated-reload"

const toast = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast }))

const FILE = "https://markx.app/assets/note-editor-abc123.js"
const reload = vi.fn()
const ask = vi.fn()
let uninstall: () => void

/** What Vite does when a lazy file does not load. */
async function failToLoad(message = `Failed to fetch: ${FILE}`) {
  const event = new Event("vite:preloadError")
  window.dispatchEvent(Object.assign(event, { payload: new Error(message) }))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  sessionStorage.clear()
  document.body.innerHTML = ""
  toast.mockReset()
  reload.mockReset()
  ask.mockReset().mockResolvedValue(new Response(null, { status: 404 }))
  vi.stubGlobal("fetch", ask)
  vi.stubGlobal("location", { reload })
  uninstall = installOutdatedReload()
})
afterEach(() => {
  uninstall()
  vi.unstubAllGlobals()
})

it("reloads when the file is gone, but not over and over", async () => {
  await failToLoad()
  expect(ask).toHaveBeenCalledWith(FILE, expect.anything())
  expect(reload).toHaveBeenCalledOnce()
  await failToLoad()
  expect(reload).toHaveBeenCalledOnce()
})

it("stays when the file exists or the connection is down", async () => {
  ask.mockResolvedValueOnce(new Response())
  await failToLoad()
  ask.mockRejectedValueOnce(new TypeError("offline"))
  await failToLoad()
  expect(reload).not.toHaveBeenCalled()
  expect(toast).not.toHaveBeenCalled()
})

it("checks the first script when the browser does not name the file", async () => {
  document.body.innerHTML =
    '<link rel="modulepreload" href="https://markx.app/assets/index-1.js" />'
  await failToLoad("Importing a module script failed.")
  expect(ask).toHaveBeenCalledWith(
    "https://markx.app/assets/index-1.js",
    expect.anything()
  )
  expect(reload).toHaveBeenCalledOnce()
})

it("only offers it while the user types or a file uploads", async () => {
  document.body.innerHTML = "<input />"
  document.querySelector("input")!.focus()
  await failToLoad()
  document.body.innerHTML = ""
  await keepPageDuring(() => failToLoad())
  expect(reload).not.toHaveBeenCalled()
  expect(toast).toHaveBeenCalledTimes(2)

  const [, options] = toast.mock.calls[0]
  options.action.onClick()
  expect(reload).toHaveBeenCalledOnce()
})
