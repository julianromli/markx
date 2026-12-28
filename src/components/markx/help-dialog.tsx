import { useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FolderSimpleIcon } from "@phosphor-icons/react/dist/csr/FolderSimple"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { NoteBlankIcon } from "@phosphor-icons/react/dist/csr/NoteBlank"
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image"
import { VideoCameraIcon } from "@phosphor-icons/react/dist/csr/VideoCamera"
import { HandIcon } from "@phosphor-icons/react/dist/csr/Hand"
import { KeyboardIcon } from "@phosphor-icons/react/dist/csr/Keyboard"
import { CloudIcon } from "@phosphor-icons/react/dist/csr/Cloud"
import { CloudSlashIcon } from "@phosphor-icons/react/dist/csr/CloudSlash"
import { CloudWarningIcon } from "@phosphor-icons/react/dist/csr/CloudWarning"
import { PRIVACY_PATH, REPO_URL, SUPPORT_EMAIL } from "@/lib/site-meta"
import { CodeIcon } from "@phosphor-icons/react/dist/csr/Code"
import { CursorIcon } from "@phosphor-icons/react/dist/csr/Cursor"

function usePlatformMod() {
  const [mod, setMod] = useState("Ctrl")
  useEffect(() => {
    setMod(navigator.platform.toLowerCase().includes("mac") ? "\u2318" : "Ctrl")
  }, [])
  return mod
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex items-center rounded border border-foreground/20 bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums">
      {children}
    </kbd>
  )
}

export function HelpDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const mod = usePlatformMod()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Quick guide</DialogTitle>
          <DialogDescription>
            Everything you need to get started with markx.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5 py-1">
          <BasicsSection />
          <ShortcutsSection mod={mod} />
          <SyncSection />
          <AboutSection />
        </div>
      </DialogContent>
    </Dialog>
  )
}

function AboutSection() {
  const links = [
    { href: REPO_URL, label: "Source code" },
    { href: `${REPO_URL}/issues`, label: "Report a bug or suggest an idea" },
    { href: `mailto:${SUPPORT_EMAIL}`, label: "Email support" },
    // Full page load: the policy renders outside the workspace.
    { href: PRIVACY_PATH, label: "Privacy policy" },
  ]
  return (
    <div className="space-y-2">
      <SectionTitle icon={<CodeIcon className="size-4" weight="regular" />}>
        Free and open source
      </SectionTitle>
      <p className="text-sm text-muted-foreground">
        markx is free for everyone. Contributions are welcome.
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        {links.map((link) => (
          <li key={link.href}>
            <a
              href={link.href}
              target="_blank"
              rel="noreferrer"
              className="text-sm text-muted-foreground underline underline-offset-4"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SectionTitle({
  icon,
  children,
}: {
  icon: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold">
      {icon}
      {children}
    </h3>
  )
}

function BasicsSection() {
  const items = [
    {
      icon: <FolderSimpleIcon className="size-4" weight="regular" />,
      text: "Create folders on Home to group related links.",
    },
    {
      icon: <LinkIcon className="size-4" weight="regular" />,
      text: "Paste a URL inside a folder to add a link (bookmark).",
    },
    {
      icon: <NoteBlankIcon className="size-4" weight="regular" />,
      text: "Add notes next to your links.",
    },
    {
      icon: <ImageIcon className="size-4" weight="regular" />,
      text: "Choose Image or paste an image onto the board. Double-click or double-tap it to view, copy, or download the original.",
    },
    {
      icon: <VideoCameraIcon className="size-4" weight="regular" />,
      text: "Choose Video to upload one or to add a YouTube, Vimeo, Twitch, or Wistia link. Videos and GIFs play while you point at them, or select them on touch. Double-click or double-tap to watch in full.",
    },
    {
      icon: <HandIcon className="size-4" weight="regular" />,
      text: "Drag items to arrange; drag the corner to resize.",
    },
    {
      icon: <HandIcon className="size-4" weight="regular" />,
      text: "On touch: one finger selects or moves items; two fingers pan and pinch-zoom the board.",
    },
  ]
  return (
    <div className="space-y-2">
      <SectionTitle icon={<CursorIcon className="size-4" weight="regular" />}>
        Basics
      </SectionTitle>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li
            key={i}
            className="flex items-start gap-2 text-sm text-muted-foreground"
          >
            <span className="mt-0.5 shrink-0">{item.icon}</span>
            {item.text}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ShortcutsSection({ mod }: { mod: string }) {
  const items = [
    { keys: [mod, "N"], text: "New folder on Home" },
    { keys: [mod, "Z"], text: "Undo" },
    { keys: [mod, "Shift", "Z"], text: "Redo" },
    {
      keys: ["←", "↑", "↓", "→"],
      text: "Select the next item in that direction",
    },
    {
      keys: ["Alt", "←", "→"],
      text: "Nudge selected items (add Shift for bigger steps)",
    },
    { keys: ["Enter"], text: "Open the selected item" },
    { keys: ["F2"], text: "Edit selected folder or rename bookmark" },
    { keys: ["Delete"], text: "Delete selected items" },
    {
      keys: ["Esc"],
      text: "Cancel a drag, clear selection, or leave note editing",
    },
  ]
  return (
    <div className="space-y-2">
      <SectionTitle icon={<KeyboardIcon className="size-4" weight="regular" />}>
        Shortcuts
      </SectionTitle>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li
            key={i}
            className="flex items-center justify-between gap-2 text-sm text-muted-foreground"
          >
            <span>{item.text}</span>
            <span className="flex items-center gap-1">
              {item.keys.map((k, j) => (
                <Kbd key={j}>{k}</Kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SyncSection() {
  const items = [
    {
      icon: <CloudIcon className="size-4" weight="regular" />,
      text: "Healthy sync stays silent. No badge means your workspace is up to date.",
    },
    {
      icon: <CloudSlashIcon className="size-4" weight="regular" />,
      text: "Offline (queued). Changes are saved locally and will sync when you reconnect.",
    },
    {
      icon: <CloudWarningIcon className="size-4" weight="regular" />,
      text: "Conflict. The cloud version changed. Select the badge to resolve.",
    },
    {
      icon: <CloudWarningIcon className="size-4" weight="regular" />,
      text: "Sync issue. Last sync failed. Your changes are saved on this device. Select the badge to try again.",
    },
  ]
  return (
    <div className="space-y-2">
      <SectionTitle icon={<CloudIcon className="size-4" weight="regular" />}>
        Sync status
      </SectionTitle>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li
            key={i}
            className="flex items-start gap-2 text-sm text-muted-foreground"
          >
            <span className="mt-0.5 shrink-0">{item.icon}</span>
            {item.text}
          </li>
        ))}
      </ul>
    </div>
  )
}
