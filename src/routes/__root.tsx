import {
  HeadContent,
  Scripts,
  createRootRoute,
  useLocation,
} from "@tanstack/react-router"

import { useEffect } from "react"

import { Toaster } from "@/components/ui/sonner"
import { startAnalytics } from "@/lib/analytics"
import { installVisualViewportVars } from "@/lib/visual-viewport"
import { installOutdatedReload } from "@/components/markx/outdated-reload"
import { MarkxProvider } from "@/lib/markx/store"
import {
  OG_IMAGE_URL,
  PRIVACY_PATH,
  SITE_DESCRIPTION,
  SITE_NAME,
  titleMeta,
} from "@/lib/site-meta"
import appCss from "../styles.css?url"

const OG_IMAGE_ALT =
  "A markx board with bookmark previews and folders, next to the words: The spatial bookmark board for designers and builders."

export const Route = createRootRoute({
  // Defaults for every page. Each route adds its own title and, when it is
  // public, its canonical URL: see publicHead and privateHead.
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      ...titleMeta(SITE_NAME, SITE_DESCRIPTION),
      { name: "application-name", content: SITE_NAME },
      { name: "apple-mobile-web-app-title", content: SITE_NAME },
      { name: "theme-color", content: "#000000" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: SITE_NAME },
      { property: "og:locale", content: "en_US" },
      { property: "og:image", content: OG_IMAGE_URL },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: OG_IMAGE_ALT },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: OG_IMAGE_URL },
      { name: "twitter:image:alt", content: OG_IMAGE_ALT },
    ],
    links: [
      {
        rel: "icon",
        href: "/favicon.ico",
        sizes: "any",
      },
      {
        rel: "icon",
        href: "/favicon-markx.png",
        type: "image/png",
        sizes: "64x64",
      },
      {
        rel: "apple-touch-icon",
        href: "/apple-touch-icon.png",
        sizes: "180x180",
      },
      {
        rel: "manifest",
        href: "/manifest.json",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  notFoundComponent: () => (
    <main className="container mx-auto p-4 pt-16">
      <h1>404</h1>
      <p>The requested page could not be found.</p>
    </main>
  ),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  useEffect(() => installVisualViewportVars(), [])
  useEffect(() => installOutdatedReload(), [])
  useEffect(() => startAnalytics(), [])
  // MarkxProvider renders children only after the client bootstrap. The policy
  // must be readable without JavaScript, so it skips the workspace entirely.
  const isPrivacy = useLocation({
    select: ({ pathname }) => pathname.replace(/\/+$/, "") === PRIVACY_PATH,
  })
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="antialiased" suppressHydrationWarning>
        {isPrivacy ? (
          children
        ) : (
          <MarkxProvider>
            {children}
            <Toaster />
          </MarkxProvider>
        )}
        <Scripts />
      </body>
    </html>
  )
}
