interface ViteTypeOptions {
  strictImportMetaEnv: unknown
}

interface ImportMetaEnv {
  readonly VITE_NEON_AUTH_URL?: string
  /** Set by scripts/dev.ts when there is no database. */
  readonly VITE_GUEST_MODE?: string
}

declare namespace Cloudflare {
  interface Env {
    DATABASE_URL?: string
  }
}
