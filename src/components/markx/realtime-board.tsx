import { ConvexProvider, ConvexReactClient } from "convex/react"
import { useCallback, useMemo, useRef, useState } from "react"
import { NoteIcon } from "@phosphor-icons/react/dist/csr/Note"
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash"

import { Board } from "@/components/markx/board"
import type { BoardApi } from "@/components/markx/board"
import { WorkspaceBoardItem } from "@/components/markx/workspace-board-item"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import type { BoardItemModel } from "@/lib/markx/geometry"
import type { Note } from "@/lib/markx/types"
import { useRealtimeBoard } from "@/lib/realtime/use-realtime-board"
import type { ClientItem } from "../../../convex/items"

function toModel(item: ClientItem, folderId: string): BoardItemModel {
  const { itemId: id, kind, ...fields } = item
  return {
    id,
    kind,
    data: { ...fields, id, folderId },
  } as BoardItemModel
}

/** An untouched empty note reads back from the editor as one empty paragraph. */
const normalizeContent = (html: string) => (html === "<p></p>" ? "" : html)

export default function RealtimeBoard({
  url,
  board,
}: {
  url: string
  board: string
}) {
  const [client] = useState(
    // The outbox keeps unsent changes, so leaving needs no warning.
    () => new ConvexReactClient(url, { unsavedChangesWarning: false })
  )
  return (
    <ConvexProvider client={client}>
      <LiveBoard key={board} board={board} />
    </ConvexProvider>
  )
}

function LiveBoard({ board }: { board: string }) {
  const { items, send, online, pending } = useRealtimeBoard(board)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const trashRef = useRef<HTMLButtonElement>(null)
  const boardApiRef = useRef<BoardApi | null>(null)
  /** Content each note had when its editor opened or last saved. */
  const savedContent = useRef(new Map<string, string>())

  const models = useMemo(
    () => (items ?? []).map((item) => toModel(item, board)),
    [items, board]
  )
  const topZ = models.reduce((top, item) => Math.max(top, item.data.z), 0)

  const editNote = (id: string, content: string) => {
    savedContent.current.set(id, content)
    setEditingNoteId(id)
  }

  const handleAddNote = () => {
    const itemId = crypto.randomUUID()
    const step = (models.length % 8) * 28
    send({
      type: "create",
      item: {
        kind: "note",
        itemId,
        content: "",
        color: "yellow",
        font: "sans",
        fontSize: "m",
        x: 160 + step,
        y: 160 + step,
        z: topZ + 1,
      },
    })
    setSelectedIds(new Set([itemId]))
    editNote(itemId, "")
  }

  const handleRemove = (ids: string[]) => {
    if (ids.length === 0) return
    send({ type: "remove", itemIds: ids })
    setSelectedIds(new Set())
  }

  const handleCommitNote = useCallback(
    (itemId: string, html: string) => {
      // The editor also commits when it closes untouched. Sending that would
      // undo what someone else wrote in the note meanwhile.
      const content = normalizeContent(html)
      if (savedContent.current.get(itemId) === content) return
      savedContent.current.set(itemId, content)
      send({ type: "update", patches: [{ itemId, content }] })
    },
    [send]
  )
  const handleExitNoteEdit = useCallback(() => setEditingNoteId(null), [])
  const handleNoteStyleChange = useCallback(
    (
      itemId: string,
      style: Partial<Pick<Note, "color" | "font" | "fontSize">>
    ) => send({ type: "update", patches: [{ itemId, ...style }] }),
    [send]
  )

  if (items === undefined) {
    return (
      <div className="markx-dot-bg flex h-svh items-center justify-center">
        <Spinner />
      </div>
    )
  }

  return (
    <div className="relative h-svh w-svw overflow-hidden bg-white">
      <div
        role="status"
        className="absolute top-3 left-3 z-30 flex items-center gap-2 rounded-xl bg-white/85 px-3 py-2 text-sm shadow-sm outline outline-1 outline-black/5 backdrop-blur"
      >
        <span
          className={`size-2 rounded-full ${online ? "bg-emerald-600" : "bg-amber-600"}`}
        />
        <span className="font-medium">{online ? "Live" : "Offline"}</span>
        {pending > 0 ? (
          <span className="text-ink-muted">· {pending} unsent</span>
        ) : null}
      </div>
      <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 gap-2">
        <Button onClick={handleAddNote}>
          <NoteIcon weight="regular" />
          Add note
        </Button>
        <Button
          ref={trashRef}
          variant="outline"
          disabled={selectedIds.size === 0}
          onClick={() => handleRemove([...selectedIds])}
        >
          <TrashIcon weight="regular" />
          Delete
        </Button>
      </div>
      <Board
        items={models}
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        onRaiseZ={(ids) =>
          send({
            type: "update",
            patches: ids.map((itemId) => ({ itemId, z: topZ + 1 })),
          })
        }
        onMoveItems={(moves) =>
          send({
            type: "update",
            patches: moves.map(({ id, x, y }) => ({ itemId: id, x, y })),
          })
        }
        onResizeItem={(itemId, { x, width, height }) =>
          send({ type: "update", patches: [{ itemId, x, width, height }] })
        }
        onOpenItem={(id) => {
          const item = models.find((model) => model.id === id)
          if (item?.kind === "note") editNote(id, item.data.content)
          if (item?.kind === "bookmark") {
            window.open(item.data.url, "_blank", "noopener,noreferrer")
          }
        }}
        onBlankPress={() => setEditingNoteId(null)}
        onTrashDrop={handleRemove}
        renderItem={(item, selected, dragging) => (
          <WorkspaceBoardItem
            item={item}
            selected={selected}
            interacting={dragging}
            editing={editingNoteId === item.id}
            onCommitNote={handleCommitNote}
            onExitNoteEdit={handleExitNoteEdit}
            onNoteStyleChange={handleNoteStyleChange}
          />
        )}
        trashRef={trashRef}
        editingId={editingNoteId ?? undefined}
        boardApiRef={boardApiRef}
      />
    </div>
  )
}
