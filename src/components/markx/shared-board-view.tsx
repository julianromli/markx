import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { nanoid } from "nanoid"
import { toast } from "sonner"

import { useNavigate } from "@tanstack/react-router"

import { Board } from "@/components/markx/board"
import type { BoardApi } from "@/components/markx/board"
import { AuthDialog } from "@/components/markx/auth-dialog"
import { ImageViewer } from "@/components/markx/image-viewer-loader"
import { VideoViewer } from "@/components/markx/video-viewer-loader"
import { ImageSourceContext } from "@/components/markx/image-source-context"
import { SharedBoardTools } from "@/components/markx/shared-board-tools"
import { keepPageDuring } from "@/components/markx/outdated-reload"
import { ShareCta } from "@/components/markx/share-cta"
import { WorkspaceBoardItem } from "@/components/markx/workspace-board-item"
import { ZoomDock } from "@/components/markx/zoom-dock"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { SignInIcon } from "@phosphor-icons/react/dist/csr/SignIn"
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft"
import { trackEvent } from "@/lib/analytics"
import {
  applyBookmarkMetadata,
  buildOptimisticBookmark,
} from "@/lib/markx/bookmark-meta"
import { enrichLink } from "@/lib/markx/enrich"
import {
  BOOKMARK_SIZE,
  NOTE_SIZE,
  findEmptySlot,
  fitImageToWidth,
  getBoardItemRect,
} from "@/lib/markx/geometry"
import { prepareImage } from "@/lib/markx/images"
import type { ImageSource, PreparedImage } from "@/lib/markx/images"
import {
  UploadRefused,
  addToBoard,
  storeForBoard,
} from "@/lib/markx/shared-board-adds"
import {
  isVideoFile,
  prepareLinkedVideo,
  prepareVideo,
} from "@/lib/markx/videos"
import type { LinkedVideo } from "@/lib/markx/videos"
import { useWorkspaceGlobalEvents } from "@/components/markx/use-workspace-global-events"
import { isVideo, videoProvider } from "@/lib/markx/video"
import { selectWorkspaceItems } from "@/lib/markx/workspace-items"
import { nextZ } from "@/lib/markx/state"
import { SharedBoardSyncEngine } from "@/lib/markx/shared-board-sync"
import { sharedBoardEditsStore } from "@/lib/markx/storage"
import { useMarkxStore } from "@/lib/markx/store"
import type { SharedBoardSnapshot } from "@/lib/markx/shared-board"
import { useAuthSession } from "@/lib/markx/hooks"
import { useIsMobile } from "@/hooks/use-mobile"
import { createBoardViewStore } from "@/lib/markx/board-view-store"
import { createZoomStore } from "@/lib/markx/zoom-store"
import { errorText } from "@/lib/server-error"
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
  /** The token used to load this snapshot . */
  token: string
  /** "view" = read-only public; "edit" = optimistic editable. */
  mode: "view" | "edit"
  /** Offer signed-in people who do not own the board a shortcut to it. */
  showAdd?: boolean
  /**
   * When set, shows a "Log in to edit this board" button (top-right) that
   * calls this. Used for an anonymous visitor viewing an edit-enabled link.
   */
  onRequestEdit?: () => void
  /** When set, shows a back button (top-left) that calls this. */
  onBack?: () => void
  /**
   * Show the "Make your own" pill (top-right) to anonymous viewers. It opens
   * the sign-in dialog, then offers a shortcut to this board.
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
  showAdd = true,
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
  const [zoomStore] = useState(() => createZoomStore(85))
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
    return syncEngine.subscribe((status, authoritative) => {
      if (authoritative) setState(authoritative)
      if (status === "error") {
        toast.error("Your changes are not saved", {
          id: "shared-board-save",
          description:
            "They are kept on this device. You may be signed out, or no longer be able to edit this board.",
        })
      }
    })
  }, [syncEngine])

  // Edits start from the engine's board, not from the last render, which may
  // not have what the latest save brought in yet.
  const edit = useCallback(
    (change: (prev: MarkxState) => MarkxState) => {
      if (!syncEngine) return
      const next = change(syncEngine.getLoadedState())
      setState(next)
      syncEngine.onStateChange(next, [])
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

  /** A free spot for something the user did not point at. */
  const findSpot = (size: { width: number; height: number }) => {
    const bounds = boardApiRef.current?.getViewBounds()
    if (!bounds || bounds.width === 0 || bounds.height === 0) {
      return { x: 180, y: 160 }
    }
    return findEmptySlot(items.map(getBoardItemRect), bounds, size)
  }

  const addNote = () => {
    const id = nanoid()
    const data = {
      id,
      folderId,
      content: "",
      color: "yellow",
      font: "sans",
      fontSize: "m",
      ...findSpot(NOTE_SIZE),
    } as const
    edit((prev) => addToBoard(prev, { kind: "notes", data }))
    trackEvent("item_added", { kind: "note" })
    setSelectedIds(new Set([id]))
    setEditingNoteId(id)
  }

  const addLink = async (url: string) => {
    const id = nanoid()
    const spot = findSpot(BOOKMARK_SIZE)
    const bookmark = buildOptimisticBookmark({
      id,
      folderId,
      url,
      ...spot,
      z: 0,
    })
    if (!bookmark) {
      toast("That doesn't look like a link.")
      return
    }
    // Others see the card as it is now, so it does not wait for its details.
    const data = { ...bookmark, enrichStatus: "done" as const }
    edit((prev) => addToBoard(prev, { kind: "bookmarks", data }))
    trackEvent("item_added", { kind: "link" })
    setSelectedIds(new Set([id]))
    try {
      const meta = await enrichLink({ data: { url: bookmark.url } })
      edit((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((b) =>
          b.id === id ? applyBookmarkMetadata(b, meta) : b
        ),
      }))
    } catch {
      // The link already works; only its title and picture are missing.
    }
  }

  // Nothing reaches the board once it is closed, so do not claim that it did.
  const leftRef = useRef(false)
  useEffect(() => {
    leftRef.current = false
    return () => {
      leftRef.current = true
    }
  }, [])

  const addMedia = async (
    prepared: PreparedImage | LinkedVideo,
    spot: { x: number; y: number }
  ) => {
    const stored = await storeForBoard(snapshot.boardId, prepared)
    if (leftRef.current) {
      throw new UploadRefused(
        "Some files weren't added, because you left the board before they finished uploading."
      )
    }
    const data = { ...stored, id: nanoid(), folderId, ...spot }
    edit((prev) => addToBoard(prev, { kind: "images", data }))
    trackEvent("item_added", { kind: isVideo(data) ? "video" : "image" })
    return data.id
  }

  const addFiles = (files: File[]) => keepPageDuring(() => uploadFiles(files))

  const uploadFiles = async (files: File[]) => {
    const media = files.filter(
      (file) => file.type.startsWith("image/") || isVideoFile(file)
    )
    if (media.length === 0) return
    const center = boardApiRef.current?.getViewCenter() ?? { x: 200, y: 200 }
    const progress = toast.loading(
      media.length === 1 ? "Uploading…" : `Uploading ${media.length} files…`
    )
    let problem: string | null = null
    for (const [index, file] of media.entries()) {
      try {
        const prepared = await (
          isVideoFile(file) ? prepareVideo : prepareImage
        )(file)
        if (!prepared) {
          problem = `Couldn't add ${file.name}. It's too large, or not a supported type.`
          continue
        }
        const { width, height } = fitImageToWidth(
          prepared.naturalWidth,
          prepared.naturalHeight
        )
        await addMedia(prepared, {
          x: center.x - width / 2 + index * 24,
          y: center.y - height / 2 + index * 24,
        })
      } catch (error) {
        const isRefused = error instanceof UploadRefused
        problem = isRefused
          ? error.message
          : errorText(error, `Couldn't upload ${file.name}. Please try again.`)
        // The others would be refused too.
        if (isRefused) break
      }
    }
    if (problem) toast.error(problem, { id: progress })
    else toast.dismiss(progress)
  }

  const addVideoUrl = async (url: string) => {
    try {
      const prepared = await prepareLinkedVideo(url)
      const size = fitImageToWidth(
        prepared.naturalWidth,
        prepared.naturalHeight
      )
      const id = await addMedia(prepared, findSpot(size))
      setSelectedIds(new Set([id]))
      if (videoProvider(url) === "file") return
      const meta = await enrichLink({ data: { url } }).catch(() => null)
      if (!meta) return
      edit((prev) => ({
        ...prev,
        images: prev.images.map((image) =>
          image.id === id
            ? {
                ...image,
                title: meta.title,
                ...(meta.imageUrl ? { posterUrl: meta.imageUrl } : {}),
              }
            : image
        ),
      }))
    } catch (error) {
      toast.error(
        error instanceof UploadRefused
          ? error.message
          : errorText(error, "Couldn't add this video. Please try again.")
      )
    }
  }

  useWorkspaceGlobalEvents({
    blocked: !editable,
    editing: editingNoteId != null,
    mode: "folder",
    selectedIds,
    selectedRenamable: false,
    onAddImages: addFiles,
    onCreateBookmark: addLink,
    onDeleteSelection: (ids) => {
      if (ids.length === 0) return
      toast(
        snapshot.role === "owner"
          ? "Delete this from the folder on your own board"
          : "Only the owner can delete from this board"
      )
    },
    onNewFolder: noop,
    onNewFolderUnavailable: noop,
    onPasteUrlAtHome: noop,
    onRedo: noop,
    onRename: noop,
    onUndo: noop,
    onResetInteraction: () => {
      setSelectedIds(new Set())
      setEditingNoteId(null)
    },
  })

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

  const navigate = useNavigate()
  const store = useMarkxStore()
  const [adding, setAdding] = useState(false)
  const addToMyBoard = async () => {
    setAdding(true)
    try {
      const { addBoardShortcut } = await import("@/lib/server/shared-board")
      const { boardId } = snapshot
      const result = await addBoardShortcut({
        data: token ? { token } : { boardId },
      })
      if (!result.ok) {
        toast.error(
          result.reason === "own_board"
            ? "This board is already yours."
            : "This board is no longer shared."
        )
        return
      }
      // Home would only notice at its next check for changes.
      await store
        .getSyncEngine()
        ?.adoptNewerCloudIfClean()
        .catch(() => false)
      toast.success(
        result.isNew ? "Added to your board." : "Already on your board.",
        {
          description: result.isNew
            ? "Its owner can see that you added it."
            : undefined,
          action: { label: "Open", onClick: () => void navigate({ to: "/" }) },
        }
      )
    } catch (error) {
      toast.error(
        errorText(error, "Couldn't add this board. Please try again.")
      )
    } finally {
      setAdding(false)
    }
  }

  const canAdd = showAdd && Boolean(session.user) && snapshot.role !== "owner"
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
          (showCta || onRequestEdit || canAdd) &&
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
        <span
          className={cn(
            "shrink-0 whitespace-nowrap text-ink-muted",
            // On a phone the title needs the room next to the button.
            canAdd && "max-sm:hidden"
          )}
        >
          {editable ? "· shared board" : "· read-only"}
        </span>
      </div>
      {canAdd ? (
        <Button
          variant="outline"
          size="sm"
          className="absolute top-3 right-3 z-30"
          onClick={() => void addToMyBoard()}
          disabled={adding}
        >
          {adding ? <Spinner /> : null}
          Add to my board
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
          toast.success("You're in. Keep this board on yours?", {
            action: {
              label: "Add",
              onClick: () => void addToMyBoard(),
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
      {editable ? (
        <SharedBoardTools
          onAddNote={addNote}
          onAddLink={(url) => void addLink(url)}
          onAddFiles={(files) => void addFiles(files)}
          onAddVideoUrl={(url) => void addVideoUrl(url)}
        />
      ) : null}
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

function noop() {}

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
