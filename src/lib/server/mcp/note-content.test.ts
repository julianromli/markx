import { describe, expect, it } from "vitest"

import { noteHtmlToText } from "@/lib/markx/note-text"
import { markdownToNoteHtml } from "./note-content"

describe("markdownToNoteHtml", () => {
  it("renders the formatting the note editor supports", () => {
    expect(markdownToNoteHtml("# Plan\n\n- one\n- **two**\n\n~~old~~")).toBe(
      "<h1>Plan</h1><ul><li>one</li><li><strong>two</strong></li></ul><p><s>old</s></p>"
    )
  })

  it.each([
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
    "text <svg/onload=alert(1)> text",
    "<div>\n<iframe src='https://evil.test'></iframe>\n</div>",
    "`<img src=x onerror=alert(1)>`",
    "```html\n<img src=x onerror=alert(1)>\n```",
    "| a |\n|---|\n| <img src=x onerror=alert(1)> |",
    "![<img src=x onerror=alert(1)>](https://a.test/x.png)",
    '[x](https://a.test "><img src=x onerror=alert(1)>")',
  ])("never emits markup from raw HTML: %s", (source) => {
    const host = document.createElement("div")
    host.innerHTML = markdownToNoteHtml(source)
    expect(host.querySelector("img, script, svg, iframe, div")).toBeNull()
    for (const element of host.querySelectorAll("*")) {
      const names = element.getAttributeNames()
      expect(names.filter((name) => name.startsWith("on"))).toEqual([])
    }
  })

  it.each([
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x](/relative)",
    "![x](javascript:alert(1))",
  ])("drops unsafe links but keeps their text: %s", (source) => {
    const html = markdownToNoteHtml(source)
    expect(html).not.toContain("<a")
    expect(html).toContain("x")
  })

  it("keeps http and mailto links", () => {
    expect(markdownToNoteHtml("[site](https://a.test/?a=1&b=2)")).toContain(
      'href="https://a.test/?a=1&amp;b=2"'
    )
    expect(markdownToNoteHtml("[mail](mailto:a@b.test)")).toContain(
      'href="mailto:a@b.test"'
    )
  })
})

describe("noteHtmlToText", () => {
  it("puts blocks on their own lines and decodes entities once", () => {
    expect(
      noteHtmlToText("<h1>A &amp; B</h1><ul><li>x</li></ul><p>&amp;lt;</p>")
    ).toBe("A & B\n- x\n&lt;")
  })

  it("keeps the numbers of ordered lists", () => {
    expect(
      noteHtmlToText(
        markdownToNoteHtml("1. one\n   - bullet\n   - bullet\n2. two")
      )
    ).toBe("1. one\n- bullet\n- bullet\n2. two")
    expect(
      noteHtmlToText('<ol start="3"><li><p>c</p></li><li><p>d</p></li></ol>')
    ).toBe("3. c\n4. d")
  })

  it("separates nested list items", () => {
    expect(noteHtmlToText(markdownToNoteHtml("- one\n  - nested\n- two"))).toBe(
      "- one\n- nested\n- two"
    )
  })
})
