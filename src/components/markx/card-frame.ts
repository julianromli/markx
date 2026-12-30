/**
 * Frame shared by media cards (bookmarks and images) so both read as one
 * family on the board: radius, translucent border, and layered shadow.
 */
export const cardFrame =
  "rounded-[25px] border-[3px] border-white/50 shadow-[3px_3px_8px_rgba(0,0,0,0.1),11px_10px_15px_rgba(0,0,0,0.09),24px_24px_20px_rgba(0,0,0,0.05)]"

export const cardFrameSelected = "border-board-selected"

/** Hairline that keeps light media visible against the frame. */
export const cardMediaOutline = "outline outline-1 outline-black/10"
