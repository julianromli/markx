import { useState } from "react"

import { BookmarkFallback } from "@/components/markx/bookmark-card"
import { cardFrame, cardFrameSelected } from "@/components/markx/card-frame"
import { usePreviewUrl } from "@/components/markx/image-card"
import { NOTE_COLORS } from "@/components/markx/note-color-choices"
import {
  EmptyNoteHint,
  NOTE_FONTS,
  NOTE_FONT_SIZES,
} from "@/components/markx/note-card"
import { getBoardItemRect } from "@/lib/markx/geometry"
import type { BoardItemModel } from "@/lib/markx/geometry"
import type { BoardImage, Bookmark, Note } from "@/lib/markx/types"
import { cn } from "@/lib/utils"

type Size = { width: number; height: number }
type CardProps<T> = { data: T; size: Size; selected: boolean }

/**
 * Cards for a large board seen from far away, where hundreds are on screen at
 * once. They look like the real cards but are one or two elements each, with
 * no tooltip or resize handle. Keep the shadows: measured on 1000 cards,
 * removing them made panning slower, while nested clips are what costs.
 */
export function SimpleCard({
  item,
  selected,
}: {
  item: Exclude<BoardItemModel, { kind: "folder" }>
  selected: boolean
}) {
  const { width, height } = getBoardItemRect(item)
  const size = { width, height }
  switch (item.kind) {
    case "note":
      return <SimpleNote data={item.data} size={size} selected={selected} />
    case "bookmark":
      return <SimpleBookmark data={item.data} size={size} selected={selected} />
    case "image":
      return <SimpleImage data={item.data} size={size} selected={selected} />
  }
}

function SimpleNote({ data: note, size, selected }: CardProps<Note>) {
  const shared = {
    className: cn(
      "overflow-hidden rounded-[12px] border-16 border-transparent leading-snug text-ink shadow-[3px_3px_8px_rgba(0,0,0,0.08),11px_10px_15px_rgba(0,0,0,0.06)] [&_p]:my-0 [&_p+p]:mt-2 [&_strong]:font-semibold",
      selected &&
        "ring-2 ring-board-selected/80 ring-offset-2 ring-offset-transparent"
    ),
    style: {
      ...size,
      backgroundColor: NOTE_COLORS[note.color],
      fontFamily: NOTE_FONTS[note.font],
      fontSize: NOTE_FONT_SIZES[note.fontSize],
    },
  }
  return note.content ? (
    <div {...shared} dangerouslySetInnerHTML={{ __html: note.content }} />
  ) : (
    <div {...shared}>
      <EmptyNoteHint />
    </div>
  )
}

function Picture({
  src,
  size,
  selected,
  onError,
}: {
  src: string
  size: Size
  selected: boolean
  onError: () => void
}) {
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      referrerPolicy="no-referrer"
      className={cn(
        "max-w-none bg-white object-cover",
        cardFrame,
        selected && cardFrameSelected
      )}
      style={size}
      onError={onError}
    />
  )
}

function SimpleBookmark({
  data: bookmark,
  size,
  selected,
}: CardProps<Bookmark>) {
  const [failed, setFailed] = useState<string | null>(null)
  const { imageUrl } = bookmark
  if (imageUrl && failed !== imageUrl) {
    return (
      <Picture
        src={imageUrl}
        size={size}
        selected={selected}
        onError={() => setFailed(imageUrl)}
      />
    )
  }
  return (
    <div
      className={cn(
        "overflow-hidden bg-ink",
        cardFrame,
        selected && cardFrameSelected
      )}
      style={size}
    >
      <BookmarkFallback bookmark={bookmark} />
    </div>
  )
}

function SimpleImage({ data: image, size, selected }: CardProps<BoardImage>) {
  const { url, onError } = usePreviewUrl(image)
  return url ? (
    <Picture src={url} size={size} selected={selected} onError={onError} />
  ) : (
    <div
      className={cn("bg-white", cardFrame, selected && cardFrameSelected)}
      style={size}
    />
  )
}
