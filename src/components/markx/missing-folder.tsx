import { useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useMarkxStore } from "@/lib/markx/store"

/**
 * The open folder is not in this browser's copy of the workspace. It may
 * have just been created elsewhere (another device, the MCP server), so look
 * in the cloud before saying it does not exist. Adopting the cloud version
 * updates the store, which replaces this view with the folder.
 */
export function MissingFolder() {
  const navigate = useNavigate()
  const engine = useMarkxStore().getSyncEngine()
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<"checking" | "missing" | "unknown">(
    "checking"
  )

  useEffect(() => {
    if (!engine) return
    let cancelled = false
    setResult("checking")
    engine
      .adoptNewerCloudIfClean()
      .catch(() => false)
      .then((checked) => {
        if (!cancelled) setResult(checked ? "missing" : "unknown")
      })
    return () => {
      cancelled = true
    }
  }, [engine, attempt])

  // Guests have no cloud copy to check.
  const status = engine ? result : "missing"

  return (
    <div className="markx-dot-bg flex h-svh items-center justify-center">
      {status === "checking" ? (
        <Spinner />
      ) : (
        <div className="space-y-3 text-center">
          <p className="text-sm text-black/60">
            {status === "missing"
              ? "Folder not found"
              : "Couldn't look for this folder. Check your connection."}
          </p>
          <div className="flex justify-center gap-2">
            {status === "unknown" ? (
              <Button
                variant="outline"
                onClick={() => setAttempt((count) => count + 1)}
              >
                Try again
              </Button>
            ) : null}
            <Button onClick={() => void navigate({ to: "/" })}>
              Back to markx
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
