import geistFont from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?inline"

import blue from "@/assets/markx/folders/pixel-folder-blue.svg?raw"
import green from "@/assets/markx/folders/pixel-folder-green.svg?raw"
import yellow from "@/assets/markx/folders/pixel-folder-yellow.svg?raw"
import orange from "@/assets/markx/folders/pixel-folder-orange.svg?raw"
import red from "@/assets/markx/folders/pixel-folder-red.svg?raw"
import pink from "@/assets/markx/folders/pixel-folder-pink.svg?raw"
import purple from "@/assets/markx/folders/pixel-folder-purple.svg?raw"
import {
  MIN_BOARD_PICTURES,
  SHARE_COVER_HEIGHT,
  SHARE_COVER_WIDTH,
} from "@/lib/markx/share-cover"
import type { ShareCoverStyle } from "@/lib/markx/share-cover"
import type { FolderColor } from "@/lib/markx/types"
import markxLogo from "../../../public/brand/markx-logo-flat.svg?raw"

export type LoadedPicture = {
  dataUrl: string
  ratio: number
  /** Screenshots read from their top-left corner; link previews are centred. */
  focus: "corner" | "center"
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

const CSS = `
@font-face { font-family: Geist; src: url(${geistFont}); font-weight: 100 900 }
* { box-sizing: border-box; margin: 0 }
body {
  position: relative; overflow: hidden;
  width: ${SHARE_COVER_WIDTH}px; height: ${SHARE_COVER_HEIGHT}px;
  font-family: Geist, sans-serif; color: #202020;
  background: #ebedee radial-gradient(circle, rgba(0,10,20,.13) 1.2px, transparent 1.3px) 0 0 / 40px 40px;
}
.text { position: absolute; left: 48px; top: 44px; width: 540px }
h1 {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4;
  overflow: hidden; padding-bottom: .12em;
  font-weight: 500; line-height: 1.04; letter-spacing: -.045em;
  text-wrap: balance; overflow-wrap: anywhere;
}
.summary { margin-top: 14px; font-size: 30px; letter-spacing: -.02em; color: #5f5f5f }
.brand {
  position: absolute; left: 44px; bottom: 40px;
  display: flex; align-items: center; gap: 16px;
  font-size: 42px; font-weight: 500; letter-spacing: -.04em;
}
.brand svg { width: 62px; height: 62px }
.card {
  overflow: hidden; flex: none; background: #fff;
  border: 4px solid #fff; border-radius: 24px;
  box-shadow: 3px 3px 8px rgba(0,0,0,.1), 11px 10px 18px rgba(0,0,0,.1), 24px 24px 30px rgba(0,0,0,.07);
}
.card img { display: block; width: 100%; height: 100%; object-fit: cover }
.grid {
  position: absolute; left: 632px; top: -70px; display: flex; gap: 22px;
  transform: rotate(-4deg); transform-origin: 0 50%;
}
.column { display: flex; flex-direction: column; gap: 22px; width: 350px }
.column:first-child { margin-top: 60px }
.folder { position: absolute; left: 650px; top: 172px; width: 500px; height: 500px }
.folder.front { clip-path: inset(21.2% 0 0 0) }
.pocket .card { position: absolute }
`

function card(picture: LoadedPicture, style: string): string {
  const position = picture.focus === "corner" ? "left top" : "center"
  return `<div class="card" style="${style}"><img src="${picture.dataUrl}" style="object-position:${position}"></div>`
}

const COLUMN_GAP = 22
/** Reaches past the bottom edge from either column's start, tilt included. */
const COLUMN_HEIGHT = 850

/** One column of cards, stretched when they would not reach the bottom. */
function column(pictures: LoadedPicture[]): string {
  const heights = pictures.map(({ ratio }) =>
    Math.min(330, Math.max(184, 350 / ratio))
  )
  const room = COLUMN_HEIGHT - COLUMN_GAP * (pictures.length - 1)
  const stretch = Math.max(1, room / heights.reduce((a, b) => a + b, 0))
  return `<div class="column">${pictures
    .map((picture, i) =>
      card(picture, `height:${Math.round(heights[i] * stretch)}px`)
    )
    .join("")}</div>`
}

function boardArt(pictures: LoadedPicture[]): string {
  return `<div class="grid">${column(
    pictures.filter((_, i) => i % 2 === 0)
  )}${column(pictures.filter((_, i) => i % 2 === 1))}</div>`
}

/** Where cards stick out of the folder, back to front, by number of cards. */
const POCKET_SLOTS: Record<number, string[]> = {
  1: ["left:690px;top:40px;width:410px;height:340px;transform:rotate(-3deg)"],
  2: [
    "left:676px;top:72px;width:300px;height:310px;transform:rotate(-7deg)",
    "left:806px;top:48px;width:310px;height:330px;transform:rotate(5deg)",
  ],
  3: [
    "left:672px;top:84px;width:290px;height:300px;transform:rotate(-9deg)",
    "left:850px;top:80px;width:270px;height:300px;transform:rotate(9deg)",
    "left:756px;top:36px;width:290px;height:340px;transform:rotate(-1deg)",
  ],
}

const FOLDERS: Record<FolderColor, string> = {
  blue,
  green,
  yellow,
  orange,
  red,
  pink,
  purple,
}

function folderArt(pictures: LoadedPicture[], color: FolderColor): string {
  const folder = FOLDERS[color]
  const slots = POCKET_SLOTS[Math.min(3, pictures.length)]
  // The first picture gets the last slot, which is in front.
  const cards = slots.map((slot, i) =>
    card(pictures[slots.length - 1 - i], slot)
  )
  return `<div class="pocket"><div class="folder">${folder}</div>${cards.join("")}<div class="folder front">${folder}</div></div>`
}

function titleSize(title: string): number {
  if (title.length <= 26) return 82
  return title.length <= 48 ? 70 : 56
}

/** The cover as a self-contained page: it loads nothing from the network. */
export function shareCoverHtml(input: {
  style: ShareCoverStyle
  title: string
  summary: string
  /** At least one. */
  pictures: LoadedPicture[]
  folderColor?: FolderColor
}): string {
  const { style, title, summary, pictures, folderColor = "blue" } = input
  // A picture that could not be read may leave too few for the grid.
  const art =
    style === "board" && pictures.length >= MIN_BOARD_PICTURES
      ? boardArt(pictures)
      : folderArt(pictures, folderColor)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${art}<div class="text"><h1 style="font-size:${titleSize(title)}px">${escapeHtml(title)}</h1><p class="summary">${escapeHtml(summary)}</p></div><div class="brand">${markxLogo}markx.app</div></body></html>`
}
