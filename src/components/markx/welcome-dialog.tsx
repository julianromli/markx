import { useNavigate } from "@tanstack/react-router"
import { useRef, useState } from "react"
import type { ReactNode } from "react"

import { BrowserIcon } from "@phosphor-icons/react/dist/csr/Browser"
import { CloudIcon } from "@phosphor-icons/react/dist/csr/Cloud"
import { FolderSimpleIcon } from "@phosphor-icons/react/dist/csr/FolderSimple"
import { LinkIcon } from "@phosphor-icons/react/dist/csr/Link"
import { PlugsConnectedIcon } from "@phosphor-icons/react/dist/csr/PlugsConnected"

import pixelFolder from "@/assets/markx/pixel-folder.svg"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { closeWelcome, shouldShowWelcome } from "@/lib/markx/welcome"
import { REPO_URL, SITE_TAGLINE } from "@/lib/site-meta"
import { cn } from "@/lib/utils"

const linkClass =
  "rounded-sm font-medium text-ink underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/30"

/** Introduces markx to a new visitor. Opens by itself; see `lib/markx/welcome`. */
export function WelcomeDialog() {
  const navigate = useNavigate()
  const startRef = useRef<HTMLButtonElement>(null)
  // The workspace renders only in the browser, so storage is readable here.
  const [open, setOpen] = useState(shouldShowWelcome)
  const [dontShowAgain, setDontShowAgain] = useState(false)

  function close() {
    closeWelcome(dontShowAgain)
    setOpen(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent
        initialFocus={startRef}
        className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-lg pointer-coarse:[&>[data-slot=dialog-close]]:size-11"
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="markx-dot-bg relative overflow-hidden bg-canvas px-6 pt-7 pb-6">
            <img
              src={pixelFolder}
              alt=""
              width={104}
              height={104}
              className="absolute right-8 -bottom-4 size-[104px] rotate-6 max-sm:hidden"
            />
            <img
              src="/brand/markx-logo.svg"
              alt=""
              width={40}
              height={40}
              className="size-10"
            />
            <DialogTitle className="mt-4 max-w-[17rem] text-2xl leading-[1.15] font-semibold tracking-[-0.03em] text-balance text-ink">
              {SITE_TAGLINE}
            </DialogTitle>
          </div>

          <div className="space-y-5 px-6 py-5">
            <DialogDescription className="text-pretty">
              markx keeps your links, notes, and images on an infinite canvas,
              so you can arrange them the way you think. It is free and open
              source, with no paid plan and no item limit.
            </DialogDescription>

            <ul className="space-y-4">
              <Feature
                icon={<FolderSimpleIcon className="size-5" />}
                title="Start with a folder"
              >
                Create folders on Home, then double-click one to open its
                canvas. On a phone, double-tap.
              </Feature>
              <Feature
                icon={<LinkIcon className="size-5" />}
                title="Paste anything"
              >
                Paste a URL inside a folder to get a preview card. Add notes and
                images, then drag everything where you want it.
              </Feature>
              <Feature
                icon={<CloudIcon className="size-5" />}
                title="No account needed"
              >
                Your board stays in this browser. Sign in to sync it across
                devices and share folders.
              </Feature>
              <Feature
                icon={<PlugsConnectedIcon className="size-5" />}
                title="Works with your AI apps"
              >
                Let Claude, ChatGPT, or Cursor organize your board through the
                markx MCP server.{" "}
                <a
                  href="/connect"
                  className={linkClass}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey) return
                    event.preventDefault()
                    close()
                    void navigate({ to: "/connect" })
                  }}
                >
                  Set up MCP
                </a>
              </Feature>
              <Feature
                icon={<BrowserIcon className="size-5" />}
                title="Save from any tab"
              >
                Send the page you are on to a folder with the{" "}
                <a
                  href={`${REPO_URL}/tree/main/extension#readme`}
                  target="_blank"
                  rel="noreferrer"
                  className={linkClass}
                >
                  Chrome extension
                </a>
                .
              </Feature>
            </ul>
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-3 border-t px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-muted select-none pointer-coarse:min-h-11">
            <Checkbox
              className="border-ink/30 bg-background"
              checked={dontShowAgain}
              onCheckedChange={setDontShowAgain}
            />
            Don&rsquo;t show again
          </label>
          <div className="flex gap-2 max-sm:*:flex-1">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className={cn(
                buttonVariants({ variant: "outline" }),
                "pointer-coarse:h-11 pointer-coarse:px-4"
              )}
            >
              <GitHubMark />
              GitHub
            </a>
            <Button
              ref={startRef}
              className="pointer-coarse:h-11 pointer-coarse:px-4"
              onClick={close}
            >
              Start exploring
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** GitHub's official mark, from Octicons (`mark-github-16`). */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" />
    </svg>
  )
}

function Feature({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="shrink-0 text-ink/80" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <h3 className="font-medium text-ink">{title}</h3>
        <p className="mt-0.5 text-pretty text-ink-muted">{children}</p>
      </div>
    </li>
  )
}
