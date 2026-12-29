import { defineConfig } from "vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { cloudflare } from "@cloudflare/vite-plugin"
import { clientNodeGuard } from "./scripts/vite-plugin-client-node-guard"

// Workers Builds runs this for every branch. Only `main` may use the production
// database, bucket, and accounts; see `env.preview` in wrangler.jsonc.
if (process.env.WORKERS_CI) {
  const branch = process.env.WORKERS_CI_BRANCH
  // Either guess could connect a build to the wrong database.
  if (!branch) throw new Error("WORKERS_CI_BRANCH is not set.")
  if (branch !== "main") {
    process.env.CLOUDFLARE_ENV = "preview"
    // Test data must not mix with what people do on markx.app.
    process.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN = ""
  }
}

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    devtools(),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    clientNodeGuard(),
  ],
  build: {
    rolldownOptions: {
      // `cloudflare:workers` is a runtime-provided module by the
      // Cloudflare Workers runtime. It must be externalized so the
      // bundler doesn't try to resolve it at build time.
      external: ["cloudflare:workers"],
    },
  },
})

export default config
