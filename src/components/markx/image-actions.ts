import { toast } from "sonner"

import { copyOriginal, downloadOriginal } from "@/lib/markx/images"
import type { BoardImage } from "@/lib/markx/types"

/** Copy the full-resolution image. Call directly from the user gesture. */
export async function copyImage(
  image: BoardImage,
  shareToken: string | null = null
): Promise<void> {
  try {
    await copyOriginal(image, shareToken)
    toast("Image copied")
  } catch {
    toast("Could not copy image")
  }
}

/** Download the original file. */
export async function downloadImage(
  image: BoardImage,
  shareToken: string | null = null
): Promise<void> {
  try {
    await downloadOriginal(image, shareToken)
  } catch {
    toast("Could not download image")
  }
}
