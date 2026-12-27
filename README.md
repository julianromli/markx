# markx

A spatial bookmark board. Drop links, notes, images, and folders onto an infinite
canvas and arrange them your way.

**[Open markx.app](https://markx.app)** · [Report a bug](https://github.com/julianromli/markx/issues) · [Contribute](CONTRIBUTING.md)

markx is free for everyone, with no paid plan and no item limit, and open source
under the MIT License.

## What it does

- **Works without an account.** Your board stays in your browser and works
  offline.
- **Syncs when you sign in.** Use the same board on every device.
- **Shares folders.** Send a link that lets people view, or edit with you.
- **Saves from any tab** with the [Chrome extension](extension/README.md).
- **Connects to AI apps** through a remote MCP server.

## Run it locally

You need [Bun](https://bun.sh). No accounts or keys are required.

```bash
bun install
bun run dev      # http://localhost:3000
```

This starts guest mode. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to add
sign-in, sync, and sharing.

## MCP server

`https://mcp.markx.app` is a remote [MCP](https://modelcontextprotocol.io)
server (Streamable HTTP, stateless) that lets AI apps manage a signed-in user's workspace:
folders, bookmarks, notes, images, layout, search, sharing, and shared boards.
Users add the URL to their app and sign in with their markx
account; `/connect` has per-app setup steps and lists connected apps with a
Disconnect button.

```bash
claude mcp add --transport http markx https://mcp.markx.app
```

[docs/architecture.md](docs/architecture.md) covers how it works.

## Built with

[TanStack Start](https://tanstack.com/start), React 19, and TypeScript ·
[shadcn/ui](https://ui.shadcn.com/) and Tailwind CSS v4 ·
[Tiptap](https://tiptap.dev/) for notes · IndexedDB in the browser ·
[Neon](https://neon.tech) Postgres and Auth · Cloudflare Workers, R2, and KV

## Contributing

Everyone is welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), pick an
[issue](https://github.com/julianromli/markx/issues), or open one with your idea.

## License

[MIT](LICENSE)
