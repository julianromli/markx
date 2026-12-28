import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { NoteCard } from "./note-card"
import type { Note } from "@/lib/markx/types"

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }))
vi.mock("@/hooks/use-coarse-pointer", () => ({ useCoarsePointer: () => false }))

const note: Note = {
  id: "n",
  folderId: null,
  content: "<p>Warm &amp; calm</p><ul><li><p>blue</p></li></ul>",
  color: "yellow",
  font: "sans",
  fontSize: "m",
  x: 0,
  y: 0,
  z: 1,
}
const copyButton = () =>
  screen.queryByRole("button", { name: "Copy note text" })

afterEach(() => vi.unstubAllGlobals())

it("copies the note as plain text on a read-only board", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal("navigator", { clipboard: { writeText } })
  const onBoardPress = vi.fn()
  render(
    <div onPointerDown={onBoardPress}>
      <NoteCard note={note} readOnly />
    </div>
  )
  fireEvent.pointerDown(copyButton()!)
  fireEvent.click(copyButton()!)
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith("Warm & calm\n- blue")
  )
  expect(onBoardPress).not.toHaveBeenCalled()
})

it("asks a guest to log in instead of copying", () => {
  const writeText = vi.fn()
  vi.stubGlobal("navigator", { clipboard: { writeText } })
  const onLogInToCopy = vi.fn()
  render(<NoteCard note={note} readOnly onLogInToCopy={onLogInToCopy} />)
  fireEvent.click(copyButton()!)
  expect(onLogInToCopy).toHaveBeenCalledOnce()
  expect(writeText).not.toHaveBeenCalled()
})

it("offers no copy button on an editable board or an empty note", () => {
  const view = render(<NoteCard note={note} />)
  expect(copyButton()).toBeNull()
  view.rerender(<NoteCard note={{ ...note, content: "<p></p>" }} readOnly />)
  expect(copyButton()).toBeNull()
})
