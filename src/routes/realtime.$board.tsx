import { ClientOnly, createFileRoute, notFound } from "@tanstack/react-router"
import { Suspense, lazy } from "react"

// Keeps the Convex client out of every other page's bundle.
const RealtimeBoard = lazy(() => import("@/components/markx/realtime-board"))

/** Prototype. Exists only when a Convex URL is configured, so not in builds. */
export const Route = createFileRoute("/realtime/$board")({
  beforeLoad: () => {
    if (!import.meta.env.VITE_CONVEX_URL) throw notFound()
  },
  component: RealtimeRoute,
  head: () => ({ meta: [{ name: "robots", content: "noindex" }] }),
})

function RealtimeRoute() {
  const { board } = Route.useParams()
  const url = import.meta.env.VITE_CONVEX_URL
  if (!url) return null
  return (
    <ClientOnly>
      <Suspense>
        <RealtimeBoard url={url} board={board} />
      </Suspense>
    </ClientOnly>
  )
}
