import { createContext } from "react"

import { OWN_IMAGES } from "@/lib/markx/images"
import type { ImageSource } from "@/lib/markx/images"

/** Where images on the current board read their bytes from. */
export const ImageSourceContext = createContext<ImageSource>(OWN_IMAGES)
