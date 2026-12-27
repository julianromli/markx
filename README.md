# markx

A spatial bookmark board — drop links, notes, images, and folders onto an infinite canvas and arrange them your way. Everything is stored locally in your browser (IndexedDB), so your board is private and works offline.

## Stack

- [TanStack Start](https://tanstack.com/start) + React 19 + TypeScript
- [shadcn/ui](https://ui.shadcn.com/) (base-luma) + Tailwind CSS v4
- [Tiptap](https://tiptap.dev/) for notes
- IndexedDB for local persistence

## Getting started

```bash
bun install
bun run dev      # http://localhost:3000
```

Other scripts:

```bash
bun run build    # production build
bun run preview  # preview the build
bun run typecheck
bun run test
npx playwright install chromium webkit  # once, browser binaries
bun run test:e2e # Playwright phone, tablet, and desktop flows; starts
                 # `bun run dev` itself (needs .dev.vars) unless MARKX_URL is set
```

## MCP server

`https://mcp.markx.app` is a remote [MCP](https://modelcontextprotocol.io)
server (Streamable HTTP, stateless) that lets AI apps manage a signed-in user's workspace:
folders, bookmarks, notes, images, layout, search, sharing, shared boards, and
Pro billing. Users add the URL to their app and sign in with their markx
account; `/connect` has per-app setup steps and lists connected apps with a
Disconnect button.

```bash
claude mcp add --transport http markx https://mcp.markx.app
```

Locally (and on `workers.dev`) it shares the app's origin at `/mcp`, for
example `http://localhost:3000/mcp`. `src/lib/mcp-paths.ts` decides which.

| Where | What |
| --- | --- |
| `src/lib/server/mcp/tools.server.ts` | Tool definitions |
| `src/lib/server/mcp/board-ops.ts` | Pure board edits, and what the model sees |
| `src/lib/server/mcp/board-store.server.ts` | One locked transaction per change |
| `src/lib/server/mcp/oauth.server.ts` | OAuth provider and the MCP request handler |
| `src/routes/oauth.authorize.tsx` | Consent page |

- **Access.** Neon Auth still owns sign-in. The consent page then issues a
  separate OAuth grant, read-only or read and write. Read-only connections do
  not get the write tools at all.
- **Domains.** `wrangler.jsonc` lists every custom domain of the Worker,
  because a deploy detaches the ones it does not list. The consent page stays on
  `markx.app`, where the session cookie is.
- **Storage.** Grants and tokens live in the `OAUTH_KV` namespace. Tokens only
  work on the host that issued them.
- **Notes.** Note HTML is rendered as is, so tools accept Markdown only and
  `note-content.ts` escapes any raw HTML. Keep it that way for new tools.
- **Errors.** Throw `ToolError` for messages the model should read. Anything
  else is logged and replaced with a generic message.

## Branch previews

Workers Builds deploys `main` to production and uploads every other branch as a
preview. `vite.config.ts` selects `env.preview` from `wrangler.jsonc` for those
builds, so a preview never touches production data:

| | Production | Preview |
| --- | --- | --- |
| Database and sign-in | Neon branch `production` | Neon branch `preview` (starts empty) |
| Images | R2 `markx` | R2 `markx-preview` |
| MCP grants | KV `markx-oauth-kv` | KV `markx-preview-oauth-kv` |
| Billing | on | off |

- All previews share one database. If your branch adds a migration, run its SQL
  on the Neon branch `preview` before testing, and on `production` before
  merging.
- Sign in to a preview with any email; accounts there are separate.
- Never give a variable in `env.preview` the name of a Worker secret. A deploy
  takes its secrets from the latest uploaded version, which may be a preview, so
  that would delete the secret from production.
- Bindings are not inherited: add a new one to both places in `wrangler.jsonc`.

## Adding shadcn components

```bash
npx shadcn@latest add button
```

Components live in `src/components/ui` and are imported as:

```tsx
import { Button } from "@/components/ui/button";
```

## Realtime prototype (Convex)

An experiment: a shared board at `/realtime/<any-name>` where every edit shows
up for everyone at once. It uses the normal canvas and cards, stores one Convex
document per card, and is separate from the Neon data.

```sh
bun run convex:local   # local backend, no Convex account; writes .env.local
bun run dev            # then open /realtime/demo in two browsers
```

- **Never run plain `convex dev` or `convex deploy` here** while
  `CONVEX_DEPLOY_KEY` is set: they push to whatever deployment it names. The
  script above ignores the key.
- **There is no sign-in or access check yet**, so keep it local. The route does
  not exist when `VITE_CONVEX_URL` is unset.
- Not covered: images, link previews, plan limits, undo, and opening a board
  while offline. Two people typing in one note overwrite each other.
