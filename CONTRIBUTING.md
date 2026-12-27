# Contributing to markx

Thanks for helping. Bug reports, ideas, docs, design, and code are all welcome,
from first-time contributors too. Pesan dalam bahasa Indonesia juga boleh.

## Run it

You need [Bun](https://bun.sh).

```bash
git clone https://github.com/julianromli/markx.git
cd markx
bun install
bun run dev      # http://localhost:3000
```

That is all most changes need. Without any configuration the app starts in
**guest mode**: the whole board works and is stored in your browser. Sign-in,
sync, sharing, and MCP need the setup below.

### Full setup: accounts, sync, and sharing

1. Create a free [Neon](https://neon.tech) project and turn on Neon Auth.
2. Copy `.dev.vars.example` to `.dev.vars` and fill in `DATABASE_URL`,
   `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL` from your project.
3. Create the tables: `bun --env-file=.dev.vars run db:migrate`
4. Start the app again with `bun run dev`.

Images and MCP grants use local emulation, so you do not need a Cloudflare
account. The Chrome extension has its own [README](extension/README.md).

## Make a change

1. For anything large, open an issue first so we can agree on the approach.
   Small fixes can go straight to a pull request.
2. Fork the repo and create a branch from `main`.
3. Add or update tests when behavior changes. Unit tests sit next to the
   code as `*.test.ts` or `*.test.tsx`; browser tests are in `e2e`.
4. Format your code, then run the checks that CI runs:

   ```bash
   bun run format
   bun run typecheck && bun run lint && bun run check && bun run test
   bun run build && bun run extension:build
   ```

5. Open a pull request that says what changes for the user. Add screenshots for
   UI changes, and check a phone-sized screen.

Changes to gestures, layout, or keyboard behavior should also pass the browser
tests. They run in guest mode and need no setup:

```bash
bunx playwright install chromium webkit  # once
bun run test:e2e
```

For changes to how the canvas draws or moves, compare its frame cost before and
after. Keep the preview running in one terminal and run the benchmark in
another:

```bash
bun run build && bun run preview --port 4173
```

```bash
node scripts/bench/canvas.mjs --url http://localhost:4173 --sizes 100,1000
```

## Find your way around

| Path | What |
| --- | --- |
| `src/routes` | Pages |
| `src/components/markx` | Board, cards, dialogs |
| `src/components/ui` | shadcn/ui components; add one with `bunx shadcn@latest add <name>` |
| `src/lib/markx` | Board state, geometry, undo, storage, and sync |
| `src/lib/server` | Server functions, sharing, and images |
| `src/lib/server/mcp` | MCP server |
| `extension` | Chrome extension |
| `migrations` | Database migrations |
| `e2e` | Playwright tests |
| `docs` | Architecture notes, and past design notes and plans |

## Things to know

- **Migrations.** Change `src/lib/db/schema.ts`, run `bun run db:generate` with
  `DATABASE_URL` set, and commit everything it writes under `migrations/`. Do
  not edit a migration that has been merged.
- **Privacy.** If a change collects new data, calls a new third-party service, or
  adds an extension permission, update `src/routes/privacy.tsx` in the same pull
  request.
- **Icons.** Import from `@phosphor-icons/react/dist/csr/<Icon>`, not from the
  package root. It keeps the full icon set out of the bundle.
- **Generated files.** Do not edit `src/routeTree.gen.ts` or
  `worker-configuration.d.ts` by hand.

## Conduct

Be kind and assume good intent. Harassment or personal attacks are not
tolerated, and maintainers may remove comments or block accounts for them.

By contributing you agree that your work is released under the
[MIT License](LICENSE). Report security problems as described in
[SECURITY.md](SECURITY.md), not in a public issue.
