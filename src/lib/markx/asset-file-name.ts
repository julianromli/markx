const EXTENSIONS: Partial<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "video/quicktime": "mov",
}

export function assetFileName(id: string, mime: string): string {
  const extension = EXTENSIONS[mime] ?? mime.replace(/^(image|video)\//, "")
  return `markx-${id}.${extension}`
}
