import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import {
  BOARD_LOAD_FAILED,
  BoardLoadFailedPage,
  MessagePage,
} from "@/components/markx/message-page"
import { SharedBoardView } from "@/components/markx/shared-board-view"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { LockSimpleIcon } from "@phosphor-icons/react/dist/csr/LockSimple"
import type { SharedBoardSnapshot } from "@/lib/markx/shared-board"
import { errorText } from "@/lib/server-error"
import { loadSharedBoardById } from "@/lib/server/shared-board"
import { privateHead } from "@/lib/site-meta"

export const Route = createFileRoute("/b/$boardId")({
  component: SharedBoardByIdRoute,
  head: () => privateHead("Shared board · markx"),
})

function SharedBoardByIdRoute() {
  const { boardId } = Route.useParams()
  const navigate = useNavigate()
  const [snapshot, setSnapshot] = useState<
    SharedBoardSnapshot | null | undefined
  >(undefined)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    loadSharedBoardById({ data: { boardId } })
      .then((snap) => {
        if (!cancelled) setSnapshot(snap)
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorText(error, BOARD_LOAD_FAILED))
      })
    return () => {
      cancelled = true
    }
  }, [boardId])

  if (loadError !== null) {
    return <BoardLoadFailedPage message={loadError} />
  }
  if (snapshot === undefined) {
    return (
      <div className="markx-dot-bg flex h-svh items-center justify-center">
        <Spinner />
      </div>
    )
  }
  if (snapshot === null) {
    return <NotAvailableShell />
  }

  // A viewer has put the board on their Home, and got here through that.
  return (
    <SharedBoardView
      snapshot={snapshot}
      token=""
      mode={snapshot.role === "viewer" ? "view" : "edit"}
      onBack={() => void navigate({ to: "/" })}
    />
  )
}

function NotAvailableShell() {
  const navigate = useNavigate()
  return (
    <MessagePage
      title="Board not available"
      description="You don't have access to this board, or it was deleted."
      icon={
        <LockSimpleIcon className="size-6 text-ink-muted" weight="regular" />
      }
    >
      <Button onClick={() => void navigate({ to: "/" })}>
        Go to my canvas
      </Button>
    </MessagePage>
  )
}
