import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import type { CSSProperties } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { SharedWithMeBoard } from "@/lib/markx/shared-board"
import { useMarkxStore } from "@/lib/markx/store"
import { errorText } from "@/lib/server-error"
import { leaveSharedBoard, listSharedWithMe } from "@/lib/server/shared-board"
import { privateHead } from "@/lib/site-meta"

export const Route = createFileRoute("/shared")({
  component: SharedWithMeRoute,
  head: () => privateHead("Shared with me · markx"),
})

function SharedWithMeRoute() {
  const navigate = useNavigate()
  const [boards, setBoards] = useState<SharedWithMeBoard[] | null | undefined>(
    undefined
  )
  const [loadError, setLoadError] = useState("")

  useEffect(() => {
    let cancelled = false
    listSharedWithMe()
      .then((rows) => {
        if (!cancelled) setBoards(rows)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadError(
          errorText(
            error,
            "Couldn't load shared boards. Refresh the page to try again."
          )
        )
        setBoards(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const store = useMarkxStore()
  const [leaving, setLeaving] = useState<string | null>(null)
  const leave = async ({ boardId, title }: SharedWithMeBoard) => {
    setLeaving(boardId)
    try {
      await leaveSharedBoard({ data: { boardId } })
      setBoards((rows) => rows?.filter((row) => row.boardId !== boardId))
      toast.success(`You left “${title}”.`)
      // Its shortcut is gone from Home too.
      await store
        .getSyncEngine()
        ?.adoptNewerCloudIfClean()
        .catch(() => false)
    } catch (error) {
      toast.error(
        errorText(error, "Couldn't leave this board. Please try again.")
      )
    } finally {
      setLeaving(null)
    }
  }

  if (boards === undefined) {
    return (
      <div className="flex h-svh items-center justify-center bg-white">
        <Spinner />
      </div>
    )
  }

  return (
    <main className="container mx-auto p-4 pt-10">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-lg font-medium">Shared with me</h1>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void navigate({ to: "/" })}
        >
          Back to my canvas
        </Button>
      </div>
      {boards === null ? (
        <p className="text-sm text-ink-muted">{loadError}</p>
      ) : boards.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No one has shared a board with you yet. When someone shares a board
          and you open an edit link or add it to your board, it appears here.
        </p>
      ) : (
        <ul className="space-y-2">
          {boards.map((b, index) => (
            <li
              key={b.boardId}
              style={
                {
                  "--stagger-index": Math.min(index, 4),
                } as CSSProperties
              }
              className="shared-board-list-item-in border-line flex items-center justify-between gap-3 rounded-xl border px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{b.title}</p>
                <p className="text-xs text-ink-muted">
                  Shared by {b.ownerEmail}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                disabled={leaving !== null}
                onClick={() => void leave(b)}
              >
                Leave
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  void navigate({
                    to: "/b/$boardId",
                    params: { boardId: b.boardId },
                  })
                }
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
