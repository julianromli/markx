import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork"
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy"
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle"
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning"
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise"
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple"
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye"
import { Avatar as OreoAvatar } from "@oreo-design/avatar/react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ShareCoverPicker } from "@/components/markx/share-cover-picker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { trackEvent } from "@/lib/analytics"
import { errorText } from "@/lib/server-error"
import { cn } from "@/lib/utils"
import {
  createSharedBoard,
  deleteSharedBoard,
  getSharedBoardAccess,
  regenerateSharedBoardLink,
  removeSharedBoardMember,
  updateSharedBoardLinkSlug,
  updateSharedBoardLinkToggles,
} from "@/lib/server/shared-board"
import {
  SHARE_SLUG_MIN,
  cleanShareSlugInput,
  isValidShareSlug,
  toShareSlug,
} from "@/lib/markx/share-slug"
import type {
  SharedBoardAccessView,
  SharedBoardMemberInfo,
} from "@/lib/markx/shared-board"
import type { Folder } from "@/lib/markx/types"

type ShareDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folder: Folder
  /** The shared board id when the folder is already shared, or null to show the create view. */
  initialBoardId: string | null
  /** Called after a successful share; the dialog switches to manage mode. */
  onShared: (result: { boardId: string }) => void
  /** Called after a successful unshare. */
  onUnshared: () => void
}

function shareUrl(token: string): string {
  if (typeof window === "undefined") return `/s/${token}`
  return `${window.location.origin}/s/${token}`
}

/** Share URL as people read it: no protocol. */
function displayUrl(token: string): string {
  return shareUrl(token).replace(/^https?:\/\//, "")
}

/** Inline form that replaces the share link row while renaming the link. */
function ShareLinkEditor({
  boardId,
  token,
  folderName,
  onSaved,
  onCancel,
}: {
  boardId: string
  token: string
  folderName: string
  onSaved: (token: string) => void
  onCancel: () => void
}) {
  // Start from the current name, or from the folder name while the link is
  // still a random code.
  const [slug, setSlug] = useState(() =>
    isValidShareSlug(token) ? token : toShareSlug(folderName)
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save() {
    const next = toShareSlug(slug)
    if (!isValidShareSlug(next)) {
      setError(`Use at least ${SHARE_SLUG_MIN} letters or numbers.`)
      return
    }
    if (next === token) {
      onCancel()
      return
    }
    setSaving(true)
    setError(null)
    try {
      const result = await updateSharedBoardLinkSlug({
        data: { boardId, slug: next },
      })
      if (result.ok) {
        onSaved(result.token)
        return
      }
      setError(
        result.reason === "taken"
          ? "That link is already taken. Try another one."
          : "Couldn't change the link. Please try again."
      )
    } catch (cause) {
      setError(errorText(cause, "Couldn't change the link. Please try again."))
    }
    setSaving(false)
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <InputGroup>
        <InputGroupAddon className="max-w-[55%] min-w-0">
          <span className="truncate font-normal">{displayUrl("")}</span>
        </InputGroupAddon>
        <InputGroupInput
          id="share-link-slug"
          autoFocus
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={slug}
          placeholder="my-board"
          aria-invalid={error !== null}
          aria-describedby="share-link-slug-hint"
          onChange={(e) => {
            setSlug(cleanShareSlugInput(e.target.value))
            setError(null)
          }}
        />
      </InputGroup>
      <div className="flex items-start justify-between gap-3">
        <p
          id="share-link-slug-hint"
          aria-live="polite"
          className={cn(
            "text-xs text-pretty",
            error ? "text-destructive" : "text-ink-muted"
          )}
        >
          {error ??
            "The current link stops working when you save. A simple name is easier for others to guess."}
        </p>
        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving || !slug}>
            {saving ? <Spinner /> : null}
            Save
          </Button>
        </div>
      </div>
    </form>
  )
}

function initials(email: string): string {
  const name = email.split("@")[0]
  const parts = name.split(/[._-]/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

export function ShareDialog({
  open,
  onOpenChange,
  folder,
  initialBoardId,
  onShared,
  onUnshared,
}: ShareDialogProps) {
  const [boardId, setBoardId] = useState<string | null>(initialBoardId)
  const [access, setAccess] = useState<SharedBoardAccessView | null>(null)
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [busyToken, setBusyToken] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [editingLink, setEditingLink] = useState(false)
  /** Name saved since the current access load started. That load may have
   *  read the old name (dialog closed and reopened mid-save), so this wins. */
  const renamedToken = useRef<string | null>(null)
  /** userId of the member row currently animating out before removal. */
  const [removingId, setRemovingId] = useState<string | null>(null)
  /** Which warning is shown. Kept mounted (clipped) while collapsing so the
   *  height transition has content to interpolate against in both directions. */
  const [warning, setWarning] = useState<"disabled" | "edit">("disabled")
  // Local toggle state (synced from the link, pushed to the server on change).
  const [allowRead, setAllowRead] = useState(true)
  const [allowEdit, setAllowEdit] = useState(false)
  const toggleQueue = useRef<Promise<unknown>>(Promise.resolve())

  const onUnsharedRef = useRef(onUnshared)
  useEffect(() => {
    onUnsharedRef.current = onUnshared
  }, [onUnshared])

  // Load the manage-access view when the folder is already shared.
  useEffect(() => {
    setEditingLink(false)
    renamedToken.current = null
    if (!open || !boardId) {
      setAccess(null)
      return
    }
    let cancelled = false
    setLoading(true)
    getSharedBoardAccess({ data: { boardId } })
      .then((view) => {
        if (cancelled) return
        if (!view) {
          // Unshared on another device, so offer to share it again.
          setBoardId(null)
          onUnsharedRef.current()
          return
        }
        const token = renamedToken.current
        setAccess(
          view.link && token ? { ...view, link: { ...view.link, token } } : view
        )
        if (view.link) {
          setAllowRead(view.link.allowRead)
          setAllowEdit(view.link.allowEdit)
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return
        toast.error(errorText(error, "Couldn't load the sharing settings."))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, boardId])

  async function handleCreate() {
    setCreating(true)
    try {
      const result = await createSharedBoard({
        data: { folderId: folder.id, title: folder.name },
      })
      if (result.ok) {
        trackEvent("folder_shared")
        setBoardId(result.boardId)
        onShared({ boardId: result.boardId })
        // The board is shared by now, even if this does not load.
        const view = await getSharedBoardAccess({
          data: { boardId: result.boardId },
        }).catch(() => null)
        if (view) {
          setAccess(view)
          setAllowRead(view.link?.allowRead ?? true)
          setAllowEdit(view.link?.allowEdit ?? false)
        }
        toast.success("Board shared.")
      } else if (result.reason === "folder_not_found") {
        toast.error("That folder doesn't exist anymore.")
        onOpenChange(false)
      } else if (result.reason === "already_shared") {
        // Shared from another device since the list was loaded.
        setBoardId(result.boardId)
        onShared({ boardId: result.boardId })
        toast.message("This board is already shared.")
      } else {
        toast.error("Couldn't share the board. Please try again.")
      }
    } catch (error) {
      toast.error(
        errorText(error, "Couldn't share the board. Please try again.")
      )
    } finally {
      setCreating(false)
    }
  }

  async function copyLink(token: string) {
    try {
      await navigator.clipboard.writeText(shareUrl(token))
      toast.success("Link copied.")
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("Couldn't copy the link. Select it and copy it yourself.")
    }
  }

  async function regenerate() {
    if (!boardId) return
    setBusyToken("regen")
    try {
      const result = await regenerateSharedBoardLink({ data: { boardId } })
      if (result) {
        // The old link is off by now, even if the settings do not load.
        const view = await getSharedBoardAccess({ data: { boardId } }).catch(
          () => null
        )
        setAccess(
          (prev) =>
            view ??
            (prev?.link
              ? { ...prev, link: { ...prev.link, token: result.token } }
              : prev)
        )
        toast.success("New link created. The old one no longer works.")
      } else {
        toast.error("Couldn't create a new link. Please try again.")
      }
    } catch (error) {
      toast.error(
        errorText(error, "Couldn't create a new link. Please try again.")
      )
    } finally {
      setBusyToken(null)
    }
  }

  // Read off → edit off (edit needs read). Edit on → read on (edit implies read).
  async function setToggles(nextRead: boolean, nextEdit: boolean) {
    setAllowRead(nextRead)
    setAllowEdit(nextEdit)
    if (!boardId) return
    try {
      // One after another, so quick changes cannot be saved out of order.
      const save = toggleQueue.current.then(() =>
        updateSharedBoardLinkToggles({
          data: { boardId, allowRead: nextRead, allowEdit: nextEdit },
        })
      )
      toggleQueue.current = save.catch(() => undefined)
      if (!(await save)) throw new Error("Not saved")
      setAccess((prev) =>
        prev?.link
          ? {
              ...prev,
              link: { ...prev.link, allowRead: nextRead, allowEdit: nextEdit },
            }
          : prev
      )
    } catch (error) {
      toast.error(
        errorText(error, "Your sharing change wasn't saved. Please try again.")
      )
      // Revert on failure.
      setAllowRead(allowRead)
      setAllowEdit(allowEdit)
    }
  }

  async function removeMember(member: SharedBoardMemberInfo) {
    if (!boardId) return
    setBusyToken(`rm-${member.userId}`)
    // Start the exit animation immediately and run the server call in
    // parallel. Removal from the list happens once both the network request
    // resolves and the 120ms exit transition have settled, so the row fades
    // out instead of snapping away.
    setRemovingId(member.userId)
    try {
      const [ok] = await Promise.all([
        removeSharedBoardMember({
          data: { boardId, memberUserId: member.userId },
        }),
        new Promise((r) => setTimeout(r, 150)),
      ])
      if (ok) {
        setAccess((prev) =>
          prev
            ? {
                ...prev,
                members: prev.members.filter((m) => m.userId !== member.userId),
              }
            : prev
        )
        toast.success(`${member.email} removed.`)
      } else {
        setRemovingId(null)
        toast.error("Couldn't remove this person. Please try again.")
      }
    } catch (error) {
      setRemovingId(null)
      toast.error(
        errorText(error, "Couldn't remove this person. Please try again.")
      )
    } finally {
      setBusyToken(null)
    }
  }

  async function handleDelete() {
    if (!boardId) return
    setBusyToken("delete")
    try {
      const result = await deleteSharedBoard({ data: { boardId } })
      if (result.ok) {
        setBoardId(null)
        onUnshared()
        toast.success("Board unshared. The folder stays on your canvas.")
        onOpenChange(false)
      } else {
        toast.error("Couldn't unshare the board. Please try again.")
      }
    } catch (error) {
      toast.error(
        errorText(error, "Couldn't unshare the board. Please try again.")
      )
    } finally {
      setBusyToken(null)
    }
  }

  const link = access?.link
  const linkDisabled = !allowRead && !allowEdit

  // Track which warning to render. While the row is open we follow the live
  // toggle state; while closing we keep the last warning mounted so the
  // collapse transition has content to interpolate against (no snap).
  useEffect(() => {
    if (linkDisabled) setWarning("disabled")
    else if (allowEdit) setWarning("edit")
  }, [linkDisabled, allowEdit])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShareNetworkIcon weight="regular" />
            Share board
          </DialogTitle>
          <DialogDescription>
            {boardId
              ? linkDisabled
                ? `“${folder.name}” is shared, but the link is disabled. Turn on read or edit to share it.`
                : `“${folder.name}” is shared. Anyone with the link can see it.`
              : `Share “${folder.name}” so others can view or edit it.`}
          </DialogDescription>
        </DialogHeader>

        {!boardId ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-muted">
              Sharing lets others view or edit this folder. The folder stays on
              your canvas — nothing is moved out.
            </p>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="button" onClick={handleCreate} disabled={creating}>
                {creating ? <Spinner /> : null}
                Share board
              </Button>
            </DialogFooter>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center py-8">
            <Spinner />
          </div>
        ) : access ? (
          <div className="space-y-5">
            {/* Share link */}
            <div className="space-y-1.5">
              <Label htmlFor={editingLink ? "share-link-slug" : "share-link"}>
                Share link
              </Label>
              {editingLink && link ? (
                <ShareLinkEditor
                  boardId={access.boardId}
                  token={link.token}
                  folderName={folder.name}
                  onCancel={() => setEditingLink(false)}
                  onSaved={(token) => {
                    renamedToken.current = token
                    setAccess((prev) =>
                      prev?.link
                        ? { ...prev, link: { ...prev.link, token } }
                        : prev
                    )
                    setEditingLink(false)
                    toast.success("Link updated.")
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2 sm:flex-nowrap">
                  <Input
                    id="share-link"
                    // Own row on phones, so the end of the link stays visible.
                    className="basis-full sm:basis-auto"
                    readOnly
                    value={link ? displayUrl(link.token) : "No active link"}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="active:scale-[0.97]"
                    disabled={!link}
                    onClick={() => link && copyLink(link.token)}
                    aria-label="Copy link"
                  >
                    {copied ? (
                      <CheckCircleIcon
                        weight="fill"
                        className="size-4 animate-[copy-pop_200ms_var(--ease-out-strong)] text-green-600"
                      />
                    ) : (
                      <CopyIcon weight="regular" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={!link || busyToken === "regen"}
                    onClick={() => setEditingLink(true)}
                    aria-label="Customize link"
                  >
                    <PencilSimpleIcon weight="regular" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={busyToken === "regen"}
                    onClick={regenerate}
                    aria-label="Regenerate link"
                  >
                    <ArrowClockwiseIcon weight="regular" />
                  </Button>
                </div>
              )}
            </div>

            {/* Preview images need a working link, so wait for the saved one. */}
            {access.cover && link && (link.allowRead || link.allowEdit) ? (
              <ShareCoverPicker
                boardId={access.boardId}
                token={link.token}
                cover={access.cover}
                onChange={(style) =>
                  setAccess((prev) =>
                    prev?.cover
                      ? { ...prev, cover: { ...prev.cover, style } }
                      : prev
                  )
                }
              />
            ) : null}

            {/* Lightweight analytics */}
            <div className="border-line flex items-center justify-between rounded-xl border bg-muted/20 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <EyeIcon
                  aria-hidden
                  className="size-4 text-ink-muted"
                  weight="regular"
                />
                <div>
                  <p className="text-sm font-medium tabular-nums">
                    {access.viewCount.toLocaleString()}{" "}
                    {access.viewCount === 1 ? "view" : "views"}
                  </p>
                  <p className="text-xs text-ink-muted">Anonymous visitors</p>
                </div>
              </div>
              {access.recentViewerSeeds.length > 0 ? (
                <div
                  className="flex -space-x-1.5"
                  aria-label={`${access.recentViewerSeeds.length} recent anonymous visitors`}
                >
                  {access.recentViewerSeeds.slice(0, 6).map((seed) => (
                    <OreoAvatar
                      key={seed}
                      aria-hidden
                      shape="bloom"
                      palette="aurora-pink"
                      variantId={seed}
                      drift={8}
                      size={28}
                      className="rounded-full ring-2 ring-background"
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {/* Access toggles */}
            <div className="border-line space-y-2 rounded-xl border p-4">
              <label className="flex items-center justify-between gap-3">
                <span className="text-sm">
                  <span className="font-medium">Allow read</span>
                  <span className="block text-xs text-ink-muted">
                    Anyone with the link can view — no login needed.
                  </span>
                </span>
                <Switch
                  checked={allowRead}
                  onCheckedChange={(v) =>
                    void setToggles(v, v ? allowEdit : false)
                  }
                />
              </label>
              <div className="bg-line h-px" />
              <label className="flex items-center justify-between gap-3">
                <span className="text-sm">
                  <span className="font-medium">Allow edit</span>
                  <span className="block text-xs text-ink-muted">
                    Anyone with the link can edit after logging in.
                  </span>
                </span>
                <Switch
                  checked={allowEdit}
                  onCheckedChange={(v) =>
                    void setToggles(v ? true : allowRead, v)
                  }
                />
              </label>
            </div>

            <div className="collapsible" data-open={linkDisabled || allowEdit}>
              <div className="collapsible-inner">
                {(linkDisabled ? "disabled" : allowEdit ? "edit" : warning) ===
                "disabled" ? (
                  <p className="flex items-start gap-1.5 text-xs text-ink-muted">
                    <WarningIcon weight="regular" className="mt-0.5 shrink-0" />
                    The link is disabled — turn on read or edit to share this
                    board.
                  </p>
                ) : (
                  <p className="flex items-start gap-1.5 text-xs text-ink-muted">
                    <WarningIcon weight="regular" className="mt-0.5 shrink-0" />
                    Anyone with the link can edit this board after logging in.
                    Turn off edit to stop new editors.
                  </p>
                )}
              </div>
            </div>

            {/* Editors, and viewers who put the board on their Home */}
            <div className="space-y-1.5">
              <Label className="tabular-nums">
                People ({access.members.length})
              </Label>
              <ul className="space-y-1.5">
                {access.members.map((m) => (
                  <li
                    key={m.userId}
                    className={cn(
                      "share-item",
                      removingId === m.userId && "is-leaving"
                    )}
                  >
                    <div className="share-item-inner">
                      <div className="border-line flex items-center justify-between gap-2 rounded-md border px-3 py-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden
                            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium text-muted-foreground"
                          >
                            {initials(m.email)}
                          </span>
                          <span className="truncate text-sm">{m.email}</span>
                          <span className="shrink-0 text-xs text-ink-muted">
                            {m.role === "editor" ? "Can edit" : "Can view"}
                          </span>
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busyToken === `rm-${m.userId}`}
                          onClick={() => removeMember(m)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
                <li
                  className="collapsible list-none p-0"
                  data-open={access.members.length === 0}
                >
                  <div className="collapsible-inner">
                    <div className="border-line flex items-center gap-2 rounded-md border border-dashed px-3 py-2">
                      <span
                        aria-hidden
                        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted/50 text-[11px] font-medium text-muted-foreground/60"
                      >
                        +
                      </span>
                      <span className="text-sm text-ink-muted">
                        No one yet. Share the link to invite people.
                      </span>
                    </div>
                  </div>
                </li>
              </ul>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDelete}
                disabled={busyToken === "delete"}
              >
                {busyToken === "delete" ? <Spinner /> : null}
                Unshare & return to canvas
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <p className="text-sm text-ink-muted">
            Couldn&apos;t load the sharing settings. Close this and try again.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
