// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { RenameDialog } from "./dialogs"
import type { FolderColor } from "@/lib/markx/types"

afterEach(cleanup)

it("keeps what was edited when another device changes the folder", () => {
  const onSubmit = vi.fn()
  const dialog = (name: string, color: FolderColor) => (
    <RenameDialog
      open
      title="Edit folder"
      initialValue={name}
      initialColor={color}
      onOpenChange={() => {}}
      onSubmit={onSubmit}
    />
  )
  const { rerender } = render(dialog("Original", "blue"))
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

  // The untouched color follows the other device; the typed name stays.
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Draft" },
  })
  rerender(dialog("Original", "green"))
  save()
  expect(onSubmit).toHaveBeenLastCalledWith("Draft", "green")

  fireEvent.click(screen.getByRole("radio", { name: "pink" }))
  rerender(dialog("Renamed elsewhere", "red"))
  save()
  expect(onSubmit).toHaveBeenLastCalledWith("Draft", "pink")
})
