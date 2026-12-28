import { createFileRoute } from "@tanstack/react-router"

import { Workspace } from "@/components/markx/workspace"
import {
  SITE_DESCRIPTION,
  SITE_JSON_LD,
  SITE_TITLE,
  publicHead,
} from "@/lib/site-meta"

export const Route = createFileRoute("/")({
  component: HomePage,
  head: () => ({
    ...publicHead({
      path: "/",
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
    }),
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(SITE_JSON_LD) },
    ],
  }),
})

function HomePage() {
  return <Workspace mode="home" />
}
