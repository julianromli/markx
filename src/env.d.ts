interface ViteTypeOptions {
  strictImportMetaEnv: unknown
}

interface ImportMetaEnv {
  readonly VITE_NEON_AUTH_URL?: string
  /** Set by scripts/dev.ts when there is no database. */
  readonly VITE_GUEST_MODE?: string
  /** Turns on src/lib/analytics.ts. */
  readonly VITE_PUBLIC_POSTHOG_PROJECT_TOKEN?: string
  readonly VITE_PUBLIC_POSTHOG_HOST?: string
}

declare namespace Cloudflare {
  interface Env {
    DATABASE_URL?: string
  }
}
