import { createRouter as createTanStackRouter } from "@tanstack/react-router"
import { reportError } from "@/lib/analytics"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,

    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // The router catches these, so they never reach the browser as unhandled.
    defaultOnCatch: (error) => reportError(error, "render"),
  })

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
