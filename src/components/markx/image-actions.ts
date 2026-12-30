import { toast } from "sonner"

import { OWN_IMAGES, copyOriginal, downloadOriginal } from "@/lib/markx/images"
import type { ImageSource } from "@/lib/markx/images"
import type { BoardImage } from "@/lib/markx/types"
import { isVideo } from "@/lib/markx/video"
import { downloadVideoFile } from "@/lib/markx/videos"

/** Copy the full-resolution image. Call directly from the user gesture. */
export async function copyImage(
  image: BoardImage,
  source: ImageSource = OWN_IMAGES
): Promise<void> {
  try {
    await copyOriginal(image, source)
    toast("Image copied")
  } catch {
    toast("Couldn't copy the image. Try downloading it instead.")
  }
}

/** Download the original file. */
export async function downloadImage(
  image: BoardImage,
  source: ImageSource = OWN_IMAGES
): Promise<void> {
  const video = isVideo(image)
  try {
    if (video) await downloadVideoFile(image, source)
    else await downloadOriginal(image, source)
  } catch {
    toast(
      `Couldn't download the ${video ? "video" : "image"}. Check your connection and try again.`
    )
  }
}
