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
  const [checking, setChecking] = useState(engine != null)

  useEffect(() => {
    if (!engine) return
    let cancelled = false
    void engine.adoptNewerCloudIfClean().finally(() => {
      if (!cancelled) setChecking(false)
    })
    return () => {
      cancelled = true
    }
  }, [engine])

  return (
    <div className="markx-dot-bg flex h-svh items-center justify-center">
      {checking ? (
        <Spinner />
      ) : (
        <div className="space-y-3 text-center">
          <p className="text-sm text-black/60">Folder not found</p>
          <Button onClick={() => void navigate({ to: "/" })}>
            Back to markx
          </Button>
        </div>
      )}
    </div>
  )
}
