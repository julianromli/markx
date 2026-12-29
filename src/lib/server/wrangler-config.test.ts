import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

type Bindings = {
  vars: Record<string, string>
  r2_buckets: Array<{ bucket_name: string }>
  kv_namespaces: Array<{ id: string }>
  hyperdrive: Array<{ id: string }>
  ratelimits: Array<{ namespace_id: string }>
}

function readConfig(): Bindings & { env: { preview: Bindings } } {
  const source = readFileSync("wrangler.jsonc", "utf8")
  return JSON.parse(source.replace(/^\s*\/\/.*$/gm, "")) as ReturnType<
    typeof readConfig
  >
}

const resources = (config: Bindings) => [
  ...config.r2_buckets.map((bucket) => bucket.bucket_name),
  ...config.kv_namespaces.map((namespace) => namespace.id),
  ...config.hyperdrive.map((database) => database.id),
  ...config.ratelimits.map((limiter) => limiter.namespace_id),
  config.vars.NEON_AUTH_BASE_URL,
  config.vars.NEON_AUTH_JWKS_URL,
]

describe("preview environment", () => {
  const { env, ...production } = readConfig()

  it("shares no data store or sign-in with production", () => {
    const used = new Set(resources(production))
    expect(resources(env.preview).filter((item) => used.has(item))).toEqual([])
    expect(resources(env.preview)).toHaveLength(used.size)
  })

  // A variable that is not in production too may be shadowing a secret, and
  // the next production deploy would then lose that secret.
  it("only sets variables that production sets", () => {
    expect(Object.keys(env.preview.vars).sort()).toEqual(
      Object.keys(production.vars).sort()
    )
  })
})
