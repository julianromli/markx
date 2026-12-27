import { toast } from "sonner"

import { OWN_IMAGES, copyOriginal, downloadOriginal } from "@/lib/markx/images"
import type { ImageSource } from "@/lib/markx/images"
import type { BoardImage } from "@/lib/markx/types"

/** Copy the full-resolution image. Call directly from the user gesture. */
export async function copyImage(
  image: BoardImage,
  source: ImageSource = OWN_IMAGES
): Promise<void> {
  try {
    await copyOriginal(image, source)
    toast("Image copied")
  } catch {
    toast("Could not copy image")
  }
}

/** Download the original file. */
export async function downloadImage(
  image: BoardImage,
  source: ImageSource = OWN_IMAGES
): Promise<void> {
  try {
    await downloadOriginal(image, source)
  } catch {
    toast("Could not download image")
  }
}
