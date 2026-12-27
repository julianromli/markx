const INPUT_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
] as const

/**
 * Run `poll` every `intervalMs`, but only for someone who is there.
 *
 * A tick without any input since the previous run is held back until the next
 * input, so a visible tab nobody uses makes no requests at all and the Neon
 * compute can stay suspended. Hidden tabs skip the tick; callers already
 * check again when the tab becomes visible.
 */
export function startActivePoll(
  poll: () => void,
  intervalMs: number
): () => void {
  let sawInput = false
  let due = false
  let timer: ReturnType<typeof setInterval> | undefined

  const run = () => {
    sawInput = false
    due = false
    // A held-back run starts a new interval, so the next tick is not too soon.
    schedule()
    poll()
  }
  const handleInput = () => {
    sawInput = true
    if (due) run()
  }
  const schedule = () => {
    clearInterval(timer)
    timer = setInterval(() => {
      if (document.visibilityState === "hidden") return
      if (sawInput) run()
      else due = true
    }, intervalMs)
  }
  // Callers check on their own when the tab becomes visible again.
  const handleVisibility = () => {
    sawInput = false
    due = false
    schedule()
  }
  schedule()
  document.addEventListener("visibilitychange", handleVisibility)
  const options = { capture: true, passive: true }
  for (const name of INPUT_EVENTS) {
    window.addEventListener(name, handleInput, options)
  }

  return () => {
    clearInterval(timer)
    document.removeEventListener("visibilitychange", handleVisibility)
    for (const name of INPUT_EVENTS) {
      window.removeEventListener(name, handleInput, options)
    }
  }
}
