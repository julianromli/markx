import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { Board } from "@/components/markx/board"
import type { BoardApi } from "@/components/markx/board"
import { AuthDialog } from "@/components/markx/auth-dialog"
import { ImageViewer } from "@/components/markx/image-viewer-loader"
import { VideoViewer } from "@/components/markx/video-viewer-loader"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { ShareCta } from "@/components/markx/share-cta"
import { WorkspaceBoardItem } from "@/components/markx/workspace-board-item"
import { ZoomDock } from "@/components/markx/zoom-dock"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { SignInIcon } from "@phosphor-icons/react/dist/csr/SignIn"
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft"
import { imageAssetIds } from "@/lib/markx/board-items"
import type { ImageSource } from "@/lib/markx/images"
import { isVideo } from "@/lib/markx/video"
import { selectWorkspaceItems } from "@/lib/markx/workspace-items"
import { nextZ } from "@/lib/markx/state"
import { SharedBoardSyncEngine } from "@/lib/markx/shared-board-sync"
import { sharedBoardEditsStore } from "@/lib/markx/storage"
import type { SharedBoardSnapshot } from "@/lib/markx/shared-board"
import { useAuthSession } from "@/lib/markx/hooks"
import { useIsMobile } from "@/hooks/use-mobile"
import { createBoardViewStore } from "@/lib/markx/board-view-store"
import { DEFAULT_ZOOM_PERCENT, createZoomStore } from "@/lib/markx/zoom-store"
import { cn } from "@/lib/utils"
import type { MarkxState, Note } from "@/lib/markx/types"
import type { BoardItemModel } from "@/lib/markx/geometry"

/**
 * What a guest asked for that needs an account. Guests can pan and zoom, and
 * copy a bookmark's URL from its tooltip. This is a prompt to sign up, not
 * access control: the link itself still serves the images.
 */
const LOGIN_PROMPTS = {
  create: {
    title: "Create your free board",
    description: "Enter your email and we'll send you a one-time code.",
  },
  image: {
    title: "Log in to view this image",
    description:
      "Then you can open, copy, and download images. Enter your email and we'll send you a one-time code.",
  },
  note: {
    title: "Log in to copy this note",
    description: "Enter your email and we'll send you a one-time code.",
  },
  bookmark: {
    title: "Log in to open this link",
    description: "Enter your email and we'll send you a one-time code.",
  },
}

type SharedBoardViewProps = {
  snapshot: SharedBoardSnapshot
  /** The token used to load this snapshot (for duplicate). */
  token: string
  /** "view" = read-only public; "edit" = optimistic editable. */
  mode: "view" | "edit"
  /** Show the "Duplicate to my workspace" button. Default true. */
  showDuplicate?: boolean
  /**
   * When set, shows a "Log in to edit this board" button (top-right) that
   * calls this. Used for an anonymous visitor viewing an edit-enabled link.
   */
  onRequestEdit?: () => void
  /** When set, shows a back button (top-left) that calls this. */
  onBack?: () => void
  /**
   * Show the "Make your own" pill (top-right) to anonymous viewers. It opens
   * the sign-in dialog, then offers to duplicate this board.
   */
  showCreateCta?: boolean
}

/**
 * Render a shared board. Reuses the canvas `Board` with a local state.
 * In "view" mode all edit callbacks are no-ops (read-only). In "edit"
 * mode a SharedBoardSyncEngine debounces optimistic saves.
 */
export function SharedBoardView(props: SharedBoardViewProps) {
  const { token } = props
  const { boardId } = props.snapshot
  const imageSource = useMemo<ImageSource>(
    // The authenticated `/b/:id` route has no token and passes "".
    () => (token ? { kind: "link", token } : { kind: "board", boardId }),
    [boardId, token]
  )
  return (
    <ImageSourceContext value={imageSource}>
      {/* Another board needs its own sync engine. */}
      <SharedBoard key={boardId} {...props} />
    </ImageSourceContext>
  )
}

function SharedBoard({
  snapshot,
  token,
  mode,
  showDuplicate = true,
  onRequestEdit,
  onBack,
  showCreateCta = false,
}: SharedBoardViewProps) {
  const folderId = snapshot.state.folders.at(0)?.id ?? ""
  const [state, setState] = useState<MarkxState>(() => snapshot.state)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const boardApiRef = useRef<BoardApi | null>(null)
  const trashRef = useRef<HTMLButtonElement>(null)
  const isMobile = useIsMobile()
  const [zoomStore] = useState(() => createZoomStore(DEFAULT_ZOOM_PERCENT))
  const [viewStore] = useState(createBoardViewStore)
  const editable = mode === "edit"
  const session = useAuthSession()
  const isGuest = !editable && !session.user
  const [loginPrompt, setLoginPrompt] =
    useState<keyof typeof LOGIN_PROMPTS>("create")
  const [loginOpen, setLoginOpen] = useState(false)
  const { isPending: sessionPending } = session
  // The board opens items while the mouse is still down. A dialog opened then
  // takes the release as a click outside and closes, so wait for it.
  const pressRef = useRef({ down: false, promptOnRelease: false })
  const askToLogIn = useCallback(
    (prompt: keyof typeof LOGIN_PROMPTS) => {
      // The visitor may turn out to be logged in already.
      if (sessionPending) return
      setLoginPrompt(prompt)
      if (pressRef.current.down) pressRef.current.promptOnRelease = true
      else setLoginOpen(true)
    },
    [sessionPending]
  )
  const endPress = () => {
    const { promptOnRelease } = pressRef.current
    pressRef.current = { down: false, promptOnRelease: false }
    // After the `click` that follows the release.
    if (promptOnRelease) setTimeout(() => setLoginOpen(true))
  }
  const askToLogInForNote = useCallback(() => askToLogIn("note"), [askToLogIn])

  // Editable: sync engine backed by the saveSharedBoard server fn.
  const syncEngine = useMemo<SharedBoardSyncEngine | null>(() => {
    if (!editable) return null
    return new SharedBoardSyncEngine(
      snapshot.boardId,
      snapshot.state,
      snapshot.version,
      {
        save: async (input) => {
          const { saveSharedBoard } = await import("@/lib/server/shared-board")
          return saveSharedBoard({ data: input })
        },
        editsStore:
          snapshot.callerUserId === undefined
            ? undefined
            : sharedBoardEditsStore(snapshot.callerUserId, snapshot.boardId),
      }
    )
  }, [editable])

  useEffect(() => {
    return () => {
      void syncEngine?.flushAndDestroy()
    }
  }, [syncEngine])

  useEffect(() => {
    if (!syncEngine) return
    // Logging in to edit loads the board again, maybe with newer content.
    setState(syncEngine.getLoadedState())
    // Every save brings back what others changed meanwhile.
    return syncEngine.subscribe((_status, authoritative) => {
      if (authoritative) setState(authoritative)
    })
  }, [syncEngine])

  // Edits start from the engine's board, not from the last render, which may
  // not have what the latest save brought in yet.
  const edit = useCallback(
    (
      change: (prev: MarkxState) => MarkxState,
      deletedImageIds: string[] = []
    ) => {
      if (!syncEngine) return
      const next = change(syncEngine.getLoadedState())
      setState(next)
      syncEngine.onStateChange(next, deletedImageIds)
    },
    [syncEngine]
  )

  const items = useMemo(
    () => selectWorkspaceItems(state, { mode: "folder", folderId }),
    [state, folderId]
  )

  const handleMoveItems = useCallback(
    (updates: Array<{ id: string; x: number; y: number }>) => {
      if (updates.length === 0) return
      const map = new Map(updates.map((u) => [u.id, u]))
      edit((prev) => moveItems(prev, map))
    },
    [edit]
  )

  const handleResizeItem = useCallback(
    (id: string, rect: { x: number; width: number; height: number }) =>
      edit((prev) => resizeItem(prev, id, rect)),
    [edit]
  )

  const handleTrashDrop = useCallback(
    (ids: string[]) => {
      if (!syncEngine || ids.length === 0) return
      const idSet = new Set(ids)
      const deletedImageIds = syncEngine
        .getLoadedState()
        .images.filter((i) => idSet.has(i.id))
        .flatMap(imageAssetIds)
      edit((prev) => deleteItems(prev, idSet), deletedImageIds)
      setSelectedIds(new Set())
    },
    [edit, syncEngine]
  )

  const handleCommitNote = useCallback(
    (id: string, content: string) =>
      edit((prev) => updateNote(prev, id, { content })),
    [edit]
  )

  const handleNoteStyleChange = useCallback(
    (id: string, style: Partial<Pick<Note, "color" | "font" | "fontSize">>) =>
      edit((prev) => updateNote(prev, id, style)),
    [edit]
  )

  const handleRaiseZ = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return
      edit((prev) => {
        const { z, zCounter } = nextZ(prev)
        return raiseZ(prev, new Set(ids), z, zCounter)
      })
    },
    [edit]
  )

  const [viewedImageId, setViewedImageId] = useState<string | null>(null)
  const viewed = state.images.find((i) => i.id === viewedImageId) ?? null
  const handleOpenItem = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id)
      if (isGuest) {
        if (item?.kind === "image" || item?.kind === "bookmark") {
          askToLogIn(item.kind)
        }
        return
      }
      if (item?.kind === "bookmark" && typeof window !== "undefined") {
        window.open(item.data.url, "_blank", "noopener,noreferrer")
      }
      if (item?.kind === "image") setViewedImageId(id)
    },
    [askToLogIn, isGuest, items]
  )

  // Duplicate into the logged-in viewer's own workspace.
  const [duplicating, setDuplicating] = useState(false)
  const handleDuplicate = useCallback(async () => {
    if (!session.user) {
      toast.message("Log in to duplicate this board to your workspace.")
      return
    }
    setDuplicating(true)
    try {
      const { loadWorkspace } = await import("@/lib/server/workspace")
      const ws = await loadWorkspace()
      if (!ws) {
        toast.error("Could not load your workspace.")
        return
      }
      const { duplicateSharedBoardToWorkspace } =
        await import("@/lib/server/shared-board")
      const result = await duplicateSharedBoardToWorkspace({
        data: { token, baseVersion: ws.version },
      })
      if (result.ok) {
        toast.success("Board duplicated to your workspace.")
      } else if (result.reason === "conflict") {
        toast.error("Your workspace changed. Try again.")
      } else {
        toast.error(result.message)
      }
    } catch {
      toast.error("Could not duplicate.")
    } finally {
      setDuplicating(false)
    }
  }, [session.user, token])

  // The toast action fires after the post-login re-render, so read the
  // latest handleDuplicate (with the signed-in session) through a ref.
  const duplicateRef = useRef(handleDuplicate)
  useEffect(() => {
    duplicateRef.current = handleDuplicate
  }, [handleDuplicate])
  const showCta =
    showCreateCta && !onRequestEdit && !session.isPending && !session.user

  const renderItem = useCallback(
    (
      item: BoardItemModel,
      selected: boolean,
      dragging: boolean,
      simple: boolean
    ) => (
      <WorkspaceBoardItem
        item={item}
        selected={selected}
        simple={simple}
        interacting={dragging}
        editing={editable && editingNoteId === item.id}
        readOnly={!editable}
        onCommitNote={handleCommitNote}
        onExitNoteEdit={() => setEditingNoteId(null)}
        onNoteStyleChange={handleNoteStyleChange}
        onLogInToCopy={isGuest ? askToLogInForNote : undefined}
      />
    ),
    [
      askToLogInForNote,
      editable,
      editingNoteId,
      handleCommitNote,
      handleNoteStyleChange,
      isGuest,
    ]
  )

  return (
    <div
      className={cn(
        "relative h-svh w-svw overflow-hidden bg-white",
        isGuest && "[-webkit-touch-callout:none]"
      )}
      onPointerDownCapture={() => {
        pressRef.current.down = true
      }}
      onPointerUpCapture={endPress}
      onPointerCancelCapture={() => {
        pressRef.current = { down: false, promptOnRelease: false }
      }}
      onContextMenu={(e) => {
        // The browser's own "Save image" would skip the login.
        if (isGuest && e.target instanceof HTMLImageElement) e.preventDefault()
      }}
    >
      <div
        className={cn(
          "absolute top-3 left-3 z-30 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-xl bg-white/85 px-3 py-2 text-sm shadow-sm outline outline-1 outline-black/5 backdrop-blur",
          // Leave room for the top-right CTA (its width + an 8px gap) so a long
          // title truncates instead of sliding under it.
          (showCta || onRequestEdit) &&
            "max-w-[calc(100%-1.5rem-var(--share-cta-w)-0.5rem)] [--share-cta-w:10rem] sm:[--share-cta-w:15.5rem]"
        )}
      >
        {onBack ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="-ml-1 shrink-0"
            onClick={onBack}
            aria-label="Back to canvas"
          >
            <ArrowLeftIcon className="size-4" weight="regular" />
          </Button>
        ) : null}
        <span className="min-w-0 truncate text-base font-medium">
          {snapshot.title}
        </span>
        <span className="shrink-0 whitespace-nowrap text-ink-muted">
          {editable ? "· shared board" : "· read-only"}
        </span>
      </div>
      {showDuplicate && session.user ? (
        <Button
          variant="outline"
          size="sm"
          className="absolute top-3 right-3 z-30"
          onClick={handleDuplicate}
          disabled={duplicating}
        >
          {duplicating ? <Spinner /> : null}
          Duplicate to my workspace
        </Button>
      ) : null}
      {onRequestEdit ? (
        <Button
          variant="outline"
          size="sm"
          className="absolute top-3 right-3 z-30"
          onClick={onRequestEdit}
        >
          <SignInIcon className="size-4" weight="regular" />
          <span>
            Log in to edit<span className="max-sm:sr-only"> this board</span>
          </span>
        </Button>
      ) : null}
      {showCta ? <ShareCta onClick={() => askToLogIn("create")} /> : null}
      <AuthDialog
        open={loginOpen}
        onOpenChange={setLoginOpen}
        {...LOGIN_PROMPTS[loginPrompt]}
        onLoggedIn={() => {
          if (loginPrompt !== "create") return
          toast.success("You're in. Start from a copy of this board?", {
            action: {
              label: "Duplicate",
              onClick: () => void duplicateRef.current(),
            },
          })
        }}
      />
      <Board
        items={items}
        selectedIds={selectedIds}
        onSelectedIdsChange={editable ? setSelectedIds : () => {}}
        onRaiseZ={handleRaiseZ}
        onMoveItems={handleMoveItems}
        onResizeItem={handleResizeItem}
        onOpenItem={handleOpenItem}
        onTrashDrop={handleTrashDrop}
        renderItem={renderItem}
        trashRef={trashRef}
        editingId={editingNoteId ?? undefined}
        boardApiRef={boardApiRef}
        readOnly={!editable}
        onZoomChange={zoomStore.set}
        viewStore={viewStore}
      />
      {isMobile ? null : (
        <ZoomDock
          items={items}
          boardApiRef={boardApiRef}
          viewStore={viewStore}
          zoomStore={zoomStore}
        />
      )}
      <ImageViewer
        image={viewed && !isVideo(viewed) ? viewed : null}
        onClose={() => setViewedImageId(null)}
      />
      <VideoViewer
        video={viewed && isVideo(viewed) ? viewed : null}
        onClose={() => setViewedImageId(null)}
      />
    </div>
  )
}

/* ---------------- pure state transforms ---------------- */

function moveItems(
  state: MarkxState,
  map: Map<string, { x: number; y: number }>
): MarkxState {
  const apply = <T extends { id: string; x: number; y: number }>(
    arr: T[]
  ): T[] =>
    arr.map((it) => {
      const u = map.get(it.id)
      return u ? { ...it, x: u.x, y: u.y } : it
    })
  return {
    ...state,
    bookmarks: apply(state.bookmarks),
    notes: apply(state.notes),
    images: apply(state.images),
  }
}

function resizeItem(
  state: MarkxState,
  id: string,
  rect: { x: number; width: number; height: number }
): MarkxState {
  const patch = <
    T extends { id: string; x: number; width?: number; height?: number },
  >(
    arr: T[]
  ): T[] =>
    arr.map((it) =>
      it.id === id
        ? { ...it, x: rect.x, width: rect.width, height: rect.height }
        : it
    )
  return {
    ...state,
    bookmarks: patch(state.bookmarks),
    notes: patch(state.notes),
    images: patch(state.images),
  }
}

function updateNote(
  state: MarkxState,
  id: string,
  patch: Partial<Note>
): MarkxState {
  return {
    ...state,
    notes: state.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
  }
}

function deleteItems(state: MarkxState, idSet: Set<string>): MarkxState {
  const keep = <T extends { id: string }>(arr: T[]): T[] =>
    arr.filter((it) => !idSet.has(it.id))
  return {
    ...state,
    bookmarks: keep(state.bookmarks),
    notes: keep(state.notes),
    images: keep(state.images),
    folders: keep(state.folders),
  }
}

function raiseZ(
  state: MarkxState,
  idSet: Set<string>,
  z: number,
  zCounter: number
): MarkxState {
  const bump = <T extends { id: string; z: number }>(arr: T[]): T[] =>
    arr.map((it) => (idSet.has(it.id) ? { ...it, z } : it))
  return {
    ...state,
    zCounter,
    bookmarks: bump(state.bookmarks),
    notes: bump(state.notes),
    images: bump(state.images),
    folders: bump(state.folders),
  }
}
