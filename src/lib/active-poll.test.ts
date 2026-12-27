// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { startActivePoll } from "@/lib/active-poll"

const move = () => window.dispatchEvent(new Event("pointermove"))

describe("startActivePoll", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("polls on the interval while there is input", () => {
    const poll = vi.fn()
    const stop = startActivePoll(poll, 1000)
    move()
    expect(poll).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(poll).toHaveBeenCalledTimes(1)
    stop()
  })

  it("stays silent on an unattended tab and catches up once on input", () => {
    const poll = vi.fn()
    const stop = startActivePoll(poll, 1000)
    vi.advanceTimersByTime(60_000)
    expect(poll).not.toHaveBeenCalled()
    vi.advanceTimersByTime(900)
    move()
    move()
    expect(poll).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(900)
    expect(poll).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(100)
    expect(poll).toHaveBeenCalledTimes(2)
    stop()
  })

  it("starts over when the tab is hidden or shown", () => {
    const poll = vi.fn()
    const stop = startActivePoll(poll, 1000)
    vi.advanceTimersByTime(1000)
    const visibility = vi.spyOn(document, "visibilityState", "get")
    visibility.mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    move()
    vi.advanceTimersByTime(5000)
    expect(poll).not.toHaveBeenCalled()

    visibility.mockReturnValue("visible")
    document.dispatchEvent(new Event("visibilitychange"))
    move()
    expect(poll).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(poll).toHaveBeenCalledTimes(1)
    stop()
  })

  it("stops", () => {
    const poll = vi.fn()
    const stop = startActivePoll(poll, 1000)
    vi.advanceTimersByTime(1000)
    stop()
    move()
    vi.advanceTimersByTime(5000)
    expect(poll).not.toHaveBeenCalled()
  })
})
