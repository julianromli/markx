import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { AuthDialog } from "@/components/markx/auth-dialog"
import {
  BOARD_LOAD_FAILED,
  BoardLoadFailedPage,
  MessagePage,
} from "@/components/markx/message-page"
import { SharedBoardView } from "@/components/markx/shared-board-view"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useAuthSession } from "@/lib/markx/hooks"
import { SHARE_COVER_HEIGHT, SHARE_COVER_WIDTH } from "@/lib/markx/share-cover"
import type {
  SharedBoardMeta,
  SharedBoardSnapshot,
} from "@/lib/markx/shared-board"
import { errorText } from "@/lib/server-error"
import {
  acceptEditorLink,
  getSharedBoardMeta,
  loadSharedBoardByToken,
  recordSharedBoardViewEvent,
} from "@/lib/server/shared-board"
import { SITE_NAME, privateHead, titleMeta } from "@/lib/site-meta"

export const Route = createFileRoute("/s/$token")({
  component: SharedBoardRoute,
  // Only link previews need this; the board itself loads in the component.
  // Without it (guest mode, database down) the page keeps the site's metadata.
  loader: ({ params }) =>
    getSharedBoardMeta({ data: { token: params.token } }).catch(() => null),
  staleTime: Infinity,
  head: ({ loaderData }) =>
    loaderData ? shareHead(loaderData) : privateHead("Shared board · markx"),
})

/** Lets other sites preview the link, but keeps the board out of search. */
function shareHead({ title, description, url, imageUrl }: SharedBoardMeta) {
  const alt = `Pictures from the markx board ${title}`
  return {
    meta: [
      ...titleMeta(title, description),
      // The site's name goes in the tab, not in the preview's title.
      { title: `${title} · ${SITE_NAME}` },
      { name: "robots", content: "noindex" },
      { property: "og:url", content: url },
      ...(imageUrl
        ? [
            { property: "og:image", content: imageUrl },
            { property: "og:image:type", content: "image/jpeg" },
            { property: "og:image:width", content: String(SHARE_COVER_WIDTH) },
            {
              property: "og:image:height",
              content: String(SHARE_COVER_HEIGHT),
            },
            { property: "og:image:alt", content: alt },
            { name: "twitter:image", content: imageUrl },
            { name: "twitter:image:alt", content: alt },
          ]
        : []),
    ],
  }
}

function SharedBoardRoute() {
  const { token } = Route.useParams()
  const navigate = useNavigate()
  const session = useAuthSession()
  const [snapshot, setSnapshot] = useState<
    SharedBoardSnapshot | null | undefined
  >(undefined)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [authOpen, setAuthOpen] = useState(false)

  // Load the shared board by token (public; no login required for view).
  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    loadSharedBoardByToken({ data: { token } })
      .then((snap) => {
        if (!cancelled) setSnapshot(snap)
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorText(error, BOARD_LOAD_FAILED))
      })
    return () => {
      cancelled = true
    }
  }, [token])

  // Count one view per browser tab session. The seed changes on a new visit,
  // which gives the owner a fresh anonymous avatar without storing identity.
  useEffect(() => {
    if (!snapshot || typeof window === "undefined") return
    const sessionKey = `markx:shared-board-viewed:${token}`
    try {
      if (window.sessionStorage.getItem(sessionKey)) return
      window.sessionStorage.setItem(sessionKey, "1")
      const viewerSeed =
        typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`
      void recordSharedBoardViewEvent({ data: { token, viewerSeed } })
    } catch {
      // Private browsing can disable sessionStorage. Do not block board viewing.
    }
  }, [snapshot, token])

  // Once logged in, accept the edit link and reload.
  async function acceptAndReload() {
    try {
      const accepted = await acceptEditorLink({ data: { token } })
      if (!accepted) {
        toast.error(
          "This edit link no longer works. Ask the owner for a new one."
        )
        setSnapshot(null)
        return
      }
      const reloaded = await loadSharedBoardByToken({ data: { token } })
      setSnapshot(reloaded)
    } catch (error) {
      toast.error(
        errorText(
          error,
          "Couldn't join this board. Refresh the page to try again."
        )
      )
    }
  }

  // Resolve whether the caller can edit and whether they need to log in first.
  const role = snapshot?.role ?? null
  const canEdit = snapshot != null && (role === "owner" || role === "editor")
  const needsAccept = snapshot != null && snapshot.access === "edit" && !canEdit

  // When the edit link is held by a logged-in non-member, accept automatically.
  // This also runs right after a login through the dialog below.
  useEffect(() => {
    if (!snapshot || !needsAccept) return
    if (session.user) {
      void acceptAndReload()
    }
  }, [snapshot, needsAccept, session.user])

  if (loadError !== null) {
    return <BoardLoadFailedPage message={loadError} />
  }
  if (snapshot === undefined) {
    return <LoadingShell />
  }
  if (snapshot === null) {
    return <NotFoundShell />
  }

  // An edit link opens read-only for anyone; only editing asks for a login.
  // Logging in accepts the link and switches this same view to edit mode.
  return (
    <>
      <SharedBoardView
        snapshot={snapshot}
        token={token}
        mode={canEdit ? "edit" : "view"}
        onBack={session.user ? () => void navigate({ to: "/" }) : undefined}
        // A signed-in visitor of an edit link is about to join the board.
        showAdd={!needsAccept}
        onRequestEdit={
          needsAccept && !session.isPending && !session.user
            ? () => setAuthOpen(true)
            : undefined
        }
        showCreateCta={!canEdit && !needsAccept}
      />
      <AuthDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        title="Log in to edit this board"
        description="Enter your email and we'll send you a one-time code."
      />
    </>
  )
}

function LoadingShell() {
  return (
    <div className="markx-dot-bg flex h-svh items-center justify-center">
      <Spinner />
    </div>
  )
}

function NotFoundShell() {
  const navigate = useNavigate()
  return (
    <MessagePage
      title="Board not found"
      description="This share link was turned off or changed, or the board was deleted. Ask its owner for a new link."
    >
      <Button onClick={() => void navigate({ to: "/" })}>Go to markx</Button>
    </MessagePage>
  )
}
