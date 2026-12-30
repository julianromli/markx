import type { ReactNode } from "react"
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle"

import { Button } from "@/components/ui/button"

/** A whole page that says why there is nothing else to show. */
export function MessagePage({
  title,
  description,
  icon,
  children,
}: {
  title: string
  description: string
  icon?: ReactNode
  /** What the user can do about it. */
  children: ReactNode
}) {
  return (
    <main className="markx-dot-bg flex min-h-svh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white/80 px-6 py-10 text-center shadow-sm outline outline-1 outline-black/5 backdrop-blur">
        <div className="pointer-events-none mx-auto flex size-12 items-center justify-center rounded-full bg-black/[0.04] select-none">
          {icon ?? (
            <WarningCircleIcon
              className="size-6 text-ink-muted"
              weight="regular"
            />
          )}
        </div>
        <h1 className="mt-5 text-lg font-medium text-balance">{title}</h1>
        <p className="mt-1.5 text-sm text-pretty text-ink-muted">
          {description}
        </p>
        <div className="mt-6 flex justify-center gap-2">{children}</div>
      </div>
    </main>
  )
}

/** A full page load, so it also works when the app itself is broken. */
const openHome = () => window.location.assign("/")
const reload = () => window.location.reload()

/** Replaces the router's own error page, which can show the raw error. */
export function ErrorPage() {
  return (
    <MessagePage
      title="Something went wrong"
      description="This page ran into a problem. Reload it to try again."
    >
      <Button variant="outline" onClick={openHome}>
        Go to markx
      </Button>
      <Button onClick={reload}>Reload</Button>
    </MessagePage>
  )
}

export function NotFoundPage() {
  return (
    <MessagePage
      title="Page not found"
      description="This address doesn't lead anywhere. Check it for typos, or go back to your board."
    >
      <Button onClick={openHome}>Go to markx</Button>
    </MessagePage>
  )
}

/** The board may well exist; it just did not load. */
export function BoardLoadFailedPage({ message }: { message: string }) {
  return (
    <MessagePage title="Couldn't open this board" description={message}>
      <Button variant="outline" onClick={openHome}>
        Go to markx
      </Button>
      <Button onClick={reload}>Try again</Button>
    </MessagePage>
  )
}

export const BOARD_LOAD_FAILED =
  "Something went wrong while loading it. Check your connection and try again."
