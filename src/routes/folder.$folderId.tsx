import { createFileRoute } from "@tanstack/react-router"

import { Workspace } from "@/components/markx/workspace"
import { privateHead } from "@/lib/site-meta"

export const Route = createFileRoute("/folder/$folderId")({
  component: FolderPage,
  head: () => privateHead(),
})

function FolderPage() {
  const { folderId } = Route.useParams()
  return <Workspace mode="folder" folderId={folderId} />
}
