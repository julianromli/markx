<div align="center">
  <img src="public/brand/markx-logo-flat.svg" width="88" height="88" alt="" />
  <h1>markx</h1>
  <p>A spatial bookmark board. Drop links, notes, images, videos, and folders onto an<br />infinite canvas and arrange them your way.</p>
  <p>
    <a href="https://markx.app"><strong>Open markx.app</strong></a> ·
    <a href="CONTRIBUTING.md">Contribute</a> ·
    <a href="https://github.com/julianromli/markx/issues">Report a bug</a>
  </p>
  <p>
    <a href="https://github.com/julianromli/markx/actions/workflows/ci.yml"><img src="https://github.com/julianromli/markx/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" /></a>
  </p>
</div>

![A markx folder with four link previews and two sticky notes on a dotted canvas](docs/images/board.webp)

markx is free for everyone and open source. There is no paid plan and no item
limit.

## What it does

<img src="docs/images/mobile.webp" width="160" align="right" alt="The same kind of board on a phone" />

- **Works without an account.** Your board stays in your browser and works
  offline.
- **Syncs when you sign in.** Use the same board on every device.
- **Shares folders.** Send a link that lets people view, or edit with you.
- **Saves from any tab** with the Chrome extension.
  [Download it](https://github.com/julianromli/markx/releases/latest) and follow
  the [install steps](extension/README.md#install).
- **Connects to AI apps** through a remote MCP server.

<br clear="both" />

## Run it locally

You need [Bun](https://bun.sh). No accounts or keys are required.

```bash
bun install
bun run dev      # http://localhost:3000
```

This starts guest mode. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to add
sign-in, sync, and sharing.

## Connect an AI app

Add `https://mcp.markx.app` to any app that supports remote
[MCP](https://modelcontextprotocol.io) servers, then sign in with your markx
account. It can read and organize your folders, links, notes, images, and
videos, and you choose whether it may make changes. Setup steps for each app are at
[markx.app/connect](https://markx.app/connect).

```bash
claude mcp add --transport http markx https://mcp.markx.app
```

## Built with

| | |
| --- | --- |
| App | [TanStack Start](https://tanstack.com/start), React 19, TypeScript |
| Interface | [shadcn/ui](https://ui.shadcn.com/), Tailwind CSS v4, [Tiptap](https://tiptap.dev/) |
| Storage | IndexedDB in the browser, [Neon](https://neon.tech) Postgres and Auth |
| Hosting | Cloudflare Workers, R2, and KV |

[docs/architecture.md](docs/architecture.md) covers the MCP server and how the
hosted app is run.

## Support

Questions or trouble with your account? Email
[faiz@markx.app](mailto:faiz@markx.app). For bugs and ideas, open an
[issue](https://github.com/julianromli/markx/issues).

## Contributing

Everyone is welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), pick an
[issue](https://github.com/julianromli/markx/issues), or open one with your idea.

## License

[MIT](LICENSE)
