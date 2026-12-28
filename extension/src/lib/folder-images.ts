import blue from "../../../src/assets/markx/folders/pixel-folder-blue.svg"
import green from "../../../src/assets/markx/folders/pixel-folder-green.svg"
import yellow from "../../../src/assets/markx/folders/pixel-folder-yellow.svg"
import orange from "../../../src/assets/markx/folders/pixel-folder-orange.svg"
import red from "../../../src/assets/markx/folders/pixel-folder-red.svg"
import pink from "../../../src/assets/markx/folders/pixel-folder-pink.svg"
import purple from "../../../src/assets/markx/folders/pixel-folder-purple.svg"

const IMAGES = new Map<string | undefined, string>(
  Object.entries({ blue, green, yellow, orange, red, pink, purple })
)

/** Blue without a color, or with one this version does not know yet. */
export function folderImage(color?: string): string {
  return IMAGES.get(color) ?? blue
}
