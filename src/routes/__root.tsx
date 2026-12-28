import {
  HeadContent,
  Scripts,
  createRootRoute,
  useLocation,
} from "@tanstack/react-router"

import { useEffect } from "react"

import { Toaster } from "@/components/ui/sonner"
import { installVisualViewportVars } from "@/lib/visual-viewport"
import { MarkxProvider } from "@/lib/markx/store"
import {
  DEFAULT_OG_IMAGE_PATH,
  PRIVACY_PATH,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from "@/lib/site-meta"
import appCss from "../styles.css?url"

/** Preview crawlers follow this, so a share link must not point at the home page. */
function canonicalUrl(pathname: string): string {
  const path = pathname.replace(/\/+$/, "")
  return path === PRIVACY_PATH || path.startsWith("/s/")
    ? SITE_URL + path
    : SITE_URL
}

export const Route = createRootRoute({
  head: ({ matches }) => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      {
        title: SITE_NAME,
      },
      {
        name: "description",
        content: SITE_DESCRIPTION,
      },
      {
        name: "theme-color",
        content: "#000000",
      },
      {
        property: "og:type",
        content: "website",
      },
      {
        property: "og:site_name",
        content: SITE_NAME,
      },
      {
        property: "og:title",
        content: SITE_NAME,
      },
      {
        property: "og:description",
        content: SITE_DESCRIPTION,
      },
      {
        property: "og:url",
        content: SITE_URL,
      },
      {
        property: "og:image",
        content: SITE_URL + DEFAULT_OG_IMAGE_PATH,
      },
      {
        name: "twitter:card",
        content: "summary_large_image",
      },
      {
        name: "twitter:title",
        content: SITE_NAME,
      },
      {
        name: "twitter:description",
        content: SITE_DESCRIPTION,
      },
      {
        name: "twitter:image",
        content: SITE_URL + DEFAULT_OG_IMAGE_PATH,
      },
    ],
    links: [
      {
        rel: "canonical",
        href: canonicalUrl(matches.at(-1)?.pathname ?? "/"),
      },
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
        href: "/favicon-markx.png",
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
