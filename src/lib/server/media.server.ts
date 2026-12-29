import type { StoredAsset } from "@/lib/server/assets.server"

/**
 * Serving stored files over plain HTTP, with the byte ranges players need to
 * start quickly and seek (Safari plays nothing without them).
 */

export const MEDIA_PATH = "/media/"
/** Followed by a token that lets its holder add one file to a board. */
export const MEDIA_UPLOAD_PATH = "/media/upload/"
/** Long enough to watch a video with breaks. */
export const VIEW_LINK_TTL_S = 6 * 60 * 60

/* ------------------------------------------------------------------ */
/* Temporary links                                                    */
/* ------------------------------------------------------------------ */

/**
 * A `<video>` and an AI app's download cannot send our auth header, so they
 * get a link that carries its own permission. It is encrypted, which also
 * proves that we made it, and is checked without asking the database.
 *
 * The key is made on first use and kept in KV next to the other `markx:` keys.
 * Two locations could make one at the same moment; links from the loser stop
 * working within minutes and the app asks for a new one.
 */
const KEY_NAME = "markx:media-link-key"
const IV_BYTES = 12

type LinkClaims = StoredAsset & {
  /** Expiry, in seconds since the epoch. */
  exp: number
  /** File name for a download. */
  name?: string
}

/** How long a location keeps the key, and so how fast deleting it works. */
const KEY_MAX_AGE_MS = 10 * 60 * 1000
/** Bad links must not turn into a KV read each. */
const KEY_MIN_REFRESH_MS = 60 * 1000

let cachedKey: { key: Promise<CryptoKey>; loadedAt: number } | null = null

const toBase64Url = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64url")
const fromBase64Url = (text: string) =>
  new Uint8Array(Buffer.from(text, "base64url"))

async function loadKey(): Promise<CryptoKey> {
  const { env } = await import("cloudflare:workers")
  let secret = await env.OAUTH_KV.get(KEY_NAME)
  if (!secret) {
    secret = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
    await env.OAUTH_KV.put(KEY_NAME, secret)
  }
  return crypto.subtle.importKey(
    "raw",
    fromBase64Url(secret),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"]
  )
}

function linkKey(maxAgeMs = KEY_MAX_AGE_MS): Promise<CryptoKey> {
  if (cachedKey && Date.now() - cachedKey.loadedAt < maxAgeMs) {
    return cachedKey.key
  }
  const loading = { key: loadKey(), loadedAt: Date.now() }
  cachedKey = loading
  loading.key.catch(() => {
    if (cachedKey === loading) cachedKey = null
  })
  return loading.key
}

/**
 * Encrypt claims into a URL-safe token. `purpose` is authenticated with them,
 * so a link to watch a video can never be used to upload one, or vice versa.
 */
async function seal(claims: object, purpose?: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const sealed = await crypto.subtle.encrypt(
    cipher(iv, purpose),
    await linkKey(),
    new TextEncoder().encode(JSON.stringify(claims))
  )
  return toBase64Url(Buffer.concat([iv, new Uint8Array(sealed)]))
}

function cipher(iv: Uint8Array<ArrayBuffer>, purpose?: string) {
  return {
    name: "AES-GCM",
    iv,
    ...(purpose ? { additionalData: new TextEncoder().encode(purpose) } : {}),
  }
}

/** Path on the app's origin that serves `asset` until it expires. */
export async function createMediaPath(
  asset: StoredAsset,
  ttlSeconds: number,
  name?: string
): Promise<string> {
  const claims: LinkClaims = {
    objectKey: asset.objectKey,
    mime: asset.mime,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    ...(name ? { name } : {}),
  }
  return `${MEDIA_PATH}${await seal(claims)}`
}

async function openToken<T>(token: string, key: CryptoKey, purpose?: string) {
  const bytes = fromBase64Url(token)
  const opened = await crypto.subtle.decrypt(
    cipher(bytes.slice(0, IV_BYTES), purpose),
    key,
    bytes.slice(IV_BYTES)
  )
  return JSON.parse(new TextDecoder().decode(opened)) as T
}

/** The claims of a token we made for `purpose`, or null once it expired. */
async function unseal<T extends { exp: number }>(
  token: string,
  purpose?: string
): Promise<T | null> {
  if (!/^[\w-]{40,2000}$/.test(token)) return null
  const key = await linkKey()
  const claims = await openToken<T>(token, key, purpose).catch(async () => {
    // Another location may have replaced the key since this one read it.
    const newer = await linkKey(KEY_MIN_REFRESH_MS)
    return newer === key
      ? null
      : openToken<T>(token, newer, purpose).catch(() => null)
  })
  return claims && claims.exp * 1000 > Date.now() ? claims : null
}

/** What a link grants, or null when it is expired or not ours. */
export async function readMediaPath(
  pathname: string
): Promise<LinkClaims | null> {
  if (!pathname.startsWith(MEDIA_PATH)) return null
  return unseal<LinkClaims>(pathname.slice(MEDIA_PATH.length))
}

/** Where a file goes once it is uploaded, and on whose behalf. */
export type UploadClaims = {
  kind: "image" | "video"
  userId: string
  boardId?: string
  folderId: string | null
  /** Chosen up front, so that a link adds one item at most. */
  assetId: string
  title?: string
  x?: number
  y?: number
  exp: number
}

const UPLOAD_PURPOSE = "upload"

export async function createUploadPath(
  claims: Omit<UploadClaims, "exp">,
  ttlSeconds: number
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds
  return `${MEDIA_UPLOAD_PATH}${await seal({ ...claims, exp }, UPLOAD_PURPOSE)}`
}

export function readUploadPath(pathname: string): Promise<UploadClaims | null> {
  return unseal<UploadClaims>(
    pathname.slice(MEDIA_UPLOAD_PATH.length),
    UPLOAD_PURPOSE
  )
}

/* ------------------------------------------------------------------ */
/* Responses                                                          */
/* ------------------------------------------------------------------ */

function isObjectBody(object: R2Object): object is R2ObjectBody {
  return "body" in object
}

/** `bytes start-end/size` for the part R2 returned. */
function contentRange(range: R2Range, size: number): string {
  // The runtime lists every key and leaves the unused ones undefined.
  const { offset, length, suffix } = range as {
    offset?: number
    length?: number
    suffix?: number
  }
  const start =
    offset ?? (suffix === undefined ? 0 : Math.max(0, size - suffix))
  const end = length === undefined ? size : Math.min(size, start + length)
  return `bytes ${start}-${end - 1}/${size}`
}

/** The request starts past the end, for which R2 returns the whole file. */
function startsPastEnd(range: string | null, size: number): boolean {
  const start = /^bytes=(\d+)-/.exec(range ?? "")?.[1]
  return start !== undefined && Number(start) >= size
}

export async function serveStoredObject(
  request: Request,
  env: Env,
  asset: StoredAsset | undefined,
  extraHeaders: Record<string, string>
): Promise<Response> {
  const notFound = () =>
    new Response("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    })
  if (!asset) return notFound()

  // A range only applies to GET.
  const wantsRange = request.method === "GET" && request.headers.has("range")
  const object = await env.MARKX_BUCKET.get(asset.objectKey, {
    onlyIf: request.headers,
    ...(wantsRange ? { range: request.headers } : {}),
  })
  if (!object) return notFound()

  const mime = object.httpMetadata?.contentType ?? asset.mime
  const headers = new Headers({
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    ETag: object.httpEtag,
    "X-Content-Type-Options": "nosniff",
    // Originals are stored as uploaded and an SVG can carry scripts. `<img>`
    // never runs them; this covers opening the URL directly.
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; sandbox",
    ...extraHeaders,
  })

  // R2 leaves the body out when the browser's copy is still current.
  if (!isObjectBody(object)) return new Response(null, { status: 304, headers })

  if (wantsRange && startsPastEnd(request.headers.get("range"), object.size)) {
    void object.body.cancel()
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${object.size}` },
    })
  }

  const range = wantsRange ? object.range : undefined
  if (range) headers.set("Content-Range", contentRange(range, object.size))
  else headers.set("Content-Length", String(object.size))
  if (request.method === "HEAD") {
    void object.body.cancel()
    return new Response(null, { headers })
  }
  return new Response(object.body, { status: range ? 206 : 200, headers })
}
