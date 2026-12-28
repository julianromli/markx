import blue from "@/assets/markx/folders/pixel-folder-blue.svg"
import green from "@/assets/markx/folders/pixel-folder-green.svg"
import yellow from "@/assets/markx/folders/pixel-folder-yellow.svg"
import orange from "@/assets/markx/folders/pixel-folder-orange.svg"
import red from "@/assets/markx/folders/pixel-folder-red.svg"
import pink from "@/assets/markx/folders/pixel-folder-pink.svg"
import purple from "@/assets/markx/folders/pixel-folder-purple.svg"
import { DEFAULT_FOLDER_COLOR } from "@/lib/markx/state"
import type { FolderColor } from "@/lib/markx/types"

/** The folder picture in each color, in the order the picker shows them. */
export const FOLDER_IMAGES: Record<FolderColor, string> = {
  blue,
  green,
  yellow,
  orange,
  red,
  pink,
  purple,
}

/** Blue without a color, or with one that this version does not know. */
export function folderImage(color?: FolderColor): string {
  const known = color && Object.hasOwn(FOLDER_IMAGES, color)
  return FOLDER_IMAGES[known ? color : DEFAULT_FOLDER_COLOR]
}
