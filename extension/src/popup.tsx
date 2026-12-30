import { StrictMode, useEffect, useMemo, useRef, useState } from "react"
import type { KeyboardEvent as ReactKeyboardEvent } from "react"
import { createRoot } from "react-dom/client"
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise"
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check"
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle"
import { CloudWarningIcon } from "@phosphor-icons/react/dist/csr/CloudWarning"
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass"
import { SignInIcon } from "@phosphor-icons/react/dist/csr/SignIn"
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning"
import "@fontsource-variable/geist"
import "./popup.css"
import { fetchFolders, fetchSession, saveBookmark } from "./lib/api"
import type { ExtensionFolder, SaveBookmarkResult } from "./lib/api"
import {
  clearSession,
  getBaseUrl,
  getLastFolderId,
  getSession,
  grantDataConsent,
  hasDataConsent,
  setLastFolderId,
} from "./lib/config"
import { folderImage } from "./lib/folder-images"
import { isMacPlatform, prioritizeLastUsedFolder, tabHost } from "./lib/folders"

type View =
  | { kind: "loading" }
  | { kind: "consent" }
  | { kind: "signed-out" }
  | { kind: "picker"; folders: ExtensionFolder[] }
  | { kind: "saved"; folderName: string; folderId: string }
  | {
      kind: "error"
      variant: "network" | "session" | "generic"
      message?: string
    }

type TabInfo = {
  url: string | null
  title: string
  favIconUrl: string | null
}

function TabFavicon({ tab }: { tab: TabInfo }) {
  const [broken, setBroken] = useState(false)
  const letter = (tab.title || tabHost(tab.url) || "?").charAt(0).toUpperCase()
  if (!tab.favIconUrl || broken) {
    return (
      <span className="favicon-fallback" aria-hidden="true">
        {letter}
      </span>
    )
  }
  return (
    <img
      className="favicon"
      src={tab.favIconUrl}
      alt=""
      width={20}
      height={20}
      onError={() => setBroken(true)}
    />
  )
}

function TabHeader({ tab }: { tab: TabInfo }) {
  const host = tabHost(tab.url)
  return (
    <header className="tab-header">
      <TabFavicon tab={tab} />
      <div className="tab-meta">
        <div className="tab-title" title={tab.title || host}>
          {tab.title || host || "Untitled"}
        </div>
        {host ? <div className="tab-url">{host}</div> : null}
      </div>
    </header>
  )
}

function ShortcutHint({ enterLabel = "Save" }: { enterLabel?: string }) {
  const mod = isMacPlatform() ? "Cmd" : "Ctrl"
  return (
    <footer className="hint">
      <span>Enter {enterLabel} · esc Close</span>
      <span className="hint-keys">
        <kbd>{mod}</kbd>
        <kbd>⇧</kbd>
        <kbd>S</kbd>
      </span>
    </footer>
  )
}

function filterFolders(
  folders: ExtensionFolder[],
  query: string
): ExtensionFolder[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return folders
  return folders.filter((folder) => {
    const name = folder.name.toLowerCase()
    return words.every((word) => name.includes(word))
  })
}

function PopupApp() {
  const [view, setView] = useState<View>({ kind: "loading" })
  const [query, setQuery] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<TabInfo>({
    url: null,
    title: "",
    favIconUrl: null,
  })
  const [baseUrl, setBaseUrlState] = useState("https://markx.app")
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<number | null>(null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        window.close()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => {
    void bootstrap()
  }, [])

  useEffect(() => {
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current)
    }
  }, [])

  async function bootstrap() {
    if (!(await hasDataConsent())) {
      setView({ kind: "consent" })
      return
    }
    const [base, tabs] = await Promise.all([
      getBaseUrl(),
      chrome.tabs.query({ active: true, currentWindow: true }),
    ])
    setBaseUrlState(base)
    const active = tabs[0]
    setTab({
      url: active?.url ?? null,
      title: active?.title ?? "",
      favIconUrl: active?.favIconUrl ?? null,
    })

    // No stored session is normal after a browser restart: the request gets a
    // 401, which makes the background try to restore it from markx.
    const hadSession = (await getSession()) != null
    const session = await fetchSession()
    if (!session.ok && session.reason === "unauthorized") {
      await clearSession()
      setView(
        hadSession
          ? { kind: "error", variant: "session" }
          : { kind: "signed-out" }
      )
      return
    }
    if (!session.ok) {
      setView({ kind: "error", variant: "network" })
      return
    }
    const foldersResult = await fetchFolders()
    if (!foldersResult.ok && foldersResult.reason === "unauthorized") {
      await clearSession()
      setView({ kind: "error", variant: "session" })
      return
    }
    if (!foldersResult.ok) {
      setView({ kind: "error", variant: "network" })
      return
    }
    const lastId = await getLastFolderId()
    const folders = prioritizeLastUsedFolder(foldersResult.folders, lastId)
    const initial =
      (lastId && folders.some((folder) => folder.id === lastId)
        ? lastId
        : folders[0]?.id) ?? null
    setSelectedId(initial)
    setView({ kind: "picker", folders })
  }

  const visibleFolders = useMemo(() => {
    if (view.kind !== "picker") return []
    return filterFolders(view.folders, query)
  }, [view, query])

  useEffect(() => {
    if (view.kind !== "picker") return
    searchRef.current?.focus()
  }, [view.kind])

  useEffect(() => {
    if (view.kind !== "picker") return
    if (visibleFolders.length === 0) {
      setSelectedId(null)
      return
    }
    if (
      !selectedId ||
      !visibleFolders.some((folder) => folder.id === selectedId)
    ) {
      setSelectedId(visibleFolders[0]?.id ?? null)
    }
  }, [view.kind, visibleFolders, selectedId])

  useEffect(() => {
    if (!selectedId || !listRef.current) return
    const row = listRef.current.querySelector(
      `[data-folder-id="${CSS.escape(selectedId)}"]`
    )
    if (row instanceof HTMLElement) {
      row.scrollIntoView({ block: "nearest" })
    }
  }, [selectedId])

  useEffect(() => {
    if (view.kind !== "saved") return
    closeTimer.current = window.setTimeout(() => window.close(), 1200)
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current)
    }
  }, [view])

  async function agree() {
    setView({ kind: "loading" })
    await grantDataConsent()
    await bootstrap()
  }

  async function openSignIn() {
    const origin = new URL(baseUrl).origin
    const existing = await chrome.tabs.query({ url: `${origin}/*` })
    const existingTab = existing.at(0)
    if (existingTab != null && existingTab.id != null) {
      await chrome.tabs.update(existingTab.id, { active: true })
      await chrome.windows.update(existingTab.windowId, { focused: true })
    } else {
      await chrome.tabs.create({ url: `${baseUrl}/` })
    }
    window.close()
  }

  async function openFolder(folderId: string) {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    await chrome.tabs.create({ url: `${baseUrl}/folder/${folderId}` })
    window.close()
  }

  async function saveTo(folderId: string) {
    if (!tab.url || saving) return
    if (!/^https?:/i.test(tab.url)) {
      setView({
        kind: "error",
        variant: "generic",
        message:
          "This page can't be saved. Open a regular web page and try again.",
      })
      return
    }
    setSaving(true)
    const result: SaveBookmarkResult = await saveBookmark(folderId, tab.url)
    setSaving(false)
    if (result.ok) {
      await setLastFolderId(folderId)
      setView({
        kind: "saved",
        folderName: result.folder.name,
        folderId: result.folder.id,
      })
      return
    }
    if (result.reason === "unauthorized") {
      await clearSession()
      setView({ kind: "error", variant: "session" })
      return
    }
    if (result.reason === "network") {
      setView({ kind: "error", variant: "network" })
      return
    }
    setView({
      kind: "error",
      variant: "generic",
      message:
        result.reason === "invalid_url"
          ? "markx can't save this kind of page."
          : result.reason === "folder_not_found"
            ? "That folder isn't on your board anymore. Pick another one."
            : "Something went wrong. Try again in a moment.",
    })
  }

  function onSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (view.kind !== "picker" || visibleFolders.length === 0) {
      if (event.key === "Enter") event.preventDefault()
      return
    }
    const index = visibleFolders.findIndex((folder) => folder.id === selectedId)
    if (event.key === "ArrowDown") {
      event.preventDefault()
      const next =
        visibleFolders[Math.min(index + 1, visibleFolders.length - 1)]
      if (next) setSelectedId(next.id)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      const next = visibleFolders[Math.max(index - 1, 0)]
      if (next) setSelectedId(next.id)
    } else if (event.key === "Enter") {
      event.preventDefault()
      if (selectedId) void saveTo(selectedId)
    }
  }

  if (view.kind === "loading") {
    return (
      <div className="popup popup--status">
        <p className="lede lede-tight">Loading…</p>
      </div>
    )
  }

  if (view.kind === "consent") {
    return (
      <div className="popup popup--consent">
        <h1 className="title">Your data in markx</h1>
        <p className="lede">
          To save pages to your board, this extension uses:
        </p>
        <dl className="consent-list">
          <dt>The current tab</dt>
          <dd>
            Its address, title, and icon, when you open the extension. Only the
            address is sent to markx, when you save.
          </dd>
          <dt>Your markx account</dt>
          <dd>
            Your email, account ID, and sign-in token from markx.app. They are
            kept in memory until you close the browser. The token is sent to
            markx to load your folders and save pages.
          </dd>
        </dl>
        <p className="lede">
          We don&rsquo;t track your browsing history or sell your data.{" "}
          <a
            className="text-link"
            href="https://markx.app/privacy"
            target="_blank"
            rel="noreferrer"
          >
            Privacy policy
          </a>
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void agree()}
        >
          Agree and continue
        </button>
        <button
          type="button"
          className="btn btn-quiet"
          onClick={() => window.close()}
        >
          Not now
        </button>
      </div>
    )
  }

  if (view.kind === "signed-out") {
    return (
      <div className="popup popup--status">
        <img
          className="brand-mark"
          src={chrome.runtime.getURL("markx-logo-flat.svg")}
          alt=""
          width={36}
          height={36}
        />
        <div className="wordmark">markx</div>
        <p className="lede">Save this site to your markx board</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void openSignIn()}
        >
          <SignInIcon size={16} weight="regular" />
          Sign in to markx
        </button>
        <p className="signup">
          Don't have an account?{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => void openSignIn()}
          >
            Create one free
          </button>
        </p>
      </div>
    )
  }

  if (view.kind === "saved") {
    return (
      <div className="popup popup--status">
        <div className="status-icon status-icon--ok">
          <CheckCircleIcon size={32} weight="fill" />
        </div>
        <h1 className="title lede-clip" title={`Saved to ${view.folderName}`}>
          Saved to {view.folderName}
        </h1>
        <button
          type="button"
          className="text-link open-folder"
          onClick={() => void openFolder(view.folderId)}
        >
          Open folder
        </button>
      </div>
    )
  }

  if (view.kind === "error") {
    const title =
      view.variant === "session"
        ? "Your session expired"
        : view.variant === "network"
          ? "Couldn't reach markx"
          : "Couldn't save"
    const lede =
      view.message ??
      (view.variant === "session"
        ? "Sign in again to save this page."
        : view.variant === "network"
          ? "Check your connection, or try again in a moment."
          : "Something went wrong. Try again.")
    return (
      <div className="popup popup--status">
        <div className="status-icon">
          {view.variant === "network" ? (
            <CloudWarningIcon size={32} weight="regular" />
          ) : (
            <WarningIcon size={32} weight="regular" />
          )}
        </div>
        <h1 className="title">{title}</h1>
        <p className="lede">{lede}</p>
        {view.variant === "session" ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void openSignIn()}
          >
            <SignInIcon size={16} weight="regular" />
            Sign in again
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setView({ kind: "loading" })
              void bootstrap()
            }}
          >
            <ArrowClockwiseIcon size={16} weight="regular" />
            Try again
          </button>
        )}
      </div>
    )
  }

  const empty = visibleFolders.length === 0

  return (
    <div className="popup popup--picker">
      <TabHeader tab={tab} />
      <div className="picker-body">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (selectedId) void saveTo(selectedId)
          }}
        >
          <div className="search">
            <span className="search-icon">
              <MagnifyingGlassIcon size={16} weight="regular" />
            </span>
            <label htmlFor="folder-search" className="sr-only">
              Search folders
            </label>
            <input
              id="folder-search"
              ref={searchRef}
              type="text"
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              data-1p-ignore="true"
              placeholder="Search folders..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onSearchKeyDown}
              disabled={saving}
            />
          </div>
          {empty ? (
            <div className="empty-search">
              <p className="empty-title">No folders found</p>
            </div>
          ) : (
            <div
              className="folder-list"
              role="listbox"
              aria-label="Folders"
              ref={listRef}
            >
              {visibleFolders.map((folder) => {
                const selected = folder.id === selectedId
                return (
                  <button
                    key={folder.id}
                    type="button"
                    role="option"
                    data-folder-id={folder.id}
                    className={selected ? "folder-row selected" : "folder-row"}
                    aria-selected={selected}
                    title={folder.name}
                    disabled={saving}
                    onMouseEnter={() => setSelectedId(folder.id)}
                    onClick={() => void saveTo(folder.id)}
                  >
                    <img
                      src={folderImage(folder.color)}
                      alt=""
                      width={18}
                      height={18}
                    />
                    <span className="name">{folder.name}</span>
                    {selected ? (
                      <span className="check" aria-hidden="true">
                        <CheckIcon size={16} weight="bold" />
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          )}
        </form>
      </div>
      <ShortcutHint />
    </div>
  )
}

const root = document.getElementById("root")
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PopupApp />
    </StrictMode>
  )
}
