import { drizzle } from "drizzle-orm/node-postgres"
import { Client } from "pg"
import * as schema from "./schema"

type DatabaseEnv = {
  HYPERDRIVE?: Pick<Hyperdrive, "connectionString">
  DATABASE_URL?: string
}

/**
 * Database client factory.
 *
 * In production (Cloudflare Workers with Hyperdrive), uses
 * `env.HYPERDRIVE.connectionString` for pooled, low-latency access.
 *
 * In local development (Cloudflare Vite plugin without Hyperdrive
 * configured), falls back to `env.DATABASE_URL` from `.dev.vars`.
 *
 * A new client is created per request. Hyperdrive holds the real connections,
 * so opening one is fast, and this is the recommended pattern for Workers.
 *
 * `pg` sends a query and its values together. A driver that first asks for the
 * parameter types would need two round trips, and Hyperdrive would keep the
 * database connection reserved in between.
 *
 * `cloudflare:workers` is imported dynamically so that client bundles
 * never include the Cloudflare-specific module.
 */
export async function getDb() {
  const { env } = await import("cloudflare:workers")

  // Hyperdrive can be absent in local development, where `.dev.vars`
  // supplies the typed DATABASE_URL fallback.
  const bindings: DatabaseEnv = env
  const connectionString =
    bindings.HYPERDRIVE?.connectionString ?? bindings.DATABASE_URL

  if (!connectionString) {
    throw new Error(
      "No database connection available. Set HYPERDRIVE binding or DATABASE_URL."
    )
  }

  const client = new Client({
    connectionString,
    // Without this, a database that accepts the connection but never answers
    // would keep the request waiting forever.
    connectionTimeoutMillis: 30_000,
  })
  // Without a listener, a connection lost between queries would be an uncaught
  // error. The next query rejects anyway.
  client.on("error", (error) => {
    console.warn("[markx db] connection lost", error)
  })
  await client.connect()

  return { db: drizzle(client, { schema }), client }
}

export type DbConnection = Awaited<ReturnType<typeof getDb>>
export type Database = Awaited<ReturnType<typeof getDb>>["db"]

/**
 * Run a database operation and always release its database client.
 *
 * Keeping lifecycle management here prevents server services from leaking
 * connections when an operation throws or returns early.
 */
export async function withDb<T>(
  operation: (connection: DbConnection) => Promise<T>
): Promise<T> {
  const connection = await getDb()
  try {
    return await operation(connection)
  } finally {
    await connection.client.end()
  }
}
