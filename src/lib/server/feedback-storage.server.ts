import { AwsClient } from "aws4fetch"

/** Send a signed request to the feedback bucket in Neon Storage (S3 API). */
async function requestObject(key: string, init: RequestInit): Promise<void> {
  const { env } = await import("cloudflare:workers")
  const credential = (env as unknown as Record<string, string | undefined>)[
    env.FEEDBACK_STORAGE_KEY_NAME
  ]
  const [accessKeyId, secretAccessKey] = credential?.trim().split(":") ?? []
  if (!accessKeyId || !secretAccessKey) {
    throw new Error(`Secret ${env.FEEDBACK_STORAGE_KEY_NAME} is not set`)
  }
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: "s3",
    region: /([a-z]+-[a-z]+-\d)\.aws/.exec(env.FEEDBACK_STORAGE_URL)?.[1],
    retries: 2,
  })
  const response = await client.fetch(
    `${env.FEEDBACK_STORAGE_URL}/${key}`,
    init
  )
  if (!response.ok) {
    throw new Error(
      `Feedback storage ${init.method} failed: ${response.status} ${(await response.text()).slice(0, 300)}`
    )
  }
  await response.body?.cancel()
}

export async function putScreenshot(key: string, file: File): Promise<void> {
  await requestObject(key, {
    method: "PUT",
    // Bytes, so that the request has a length and can be repeated.
    body: await file.arrayBuffer(),
    headers: { "Content-Type": file.type },
  })
}

/** Succeeds too when the object is already gone. */
export async function deleteScreenshot(key: string): Promise<void> {
  await requestObject(key, { method: "DELETE" })
}
