import { Marked } from "marked"

/**
 * Notes are stored as Tiptap HTML and rendered with
 * `dangerouslySetInnerHTML`, on the owner's board and on public shared
 * boards. An MCP client is driven by a model that may be reading hostile
 * text, so it can only send Markdown: raw HTML is escaped, and the output is
 * limited to tags the note editor's schema (StarterKit + Underline) knows.
 */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function safeHref(href: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null
}

function link(href: string, innerHtml: string): string {
  const safe = safeHref(href)
  if (!safe) return innerHtml
  return `<a target="_blank" rel="noopener noreferrer nofollow" href="${escapeHtml(safe)}">${innerHtml}</a>`
}

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text)
    },
    link({ href, tokens }) {
      return link(href, this.parser.parseInline(tokens))
    },
    // Notes cannot hold images or tables; keep their text.
    image({ href, text }) {
      return link(href, escapeHtml(text || href))
    },
    table({ header, rows }) {
      return [header, ...rows]
        .map(
          (row) =>
            `<p>${row
              .map((cell) => this.parser.parseInline(cell.tokens))
              .join(" | ")}</p>`
        )
        .join("")
    },
    checkbox({ checked }) {
      return checked ? "☑ " : "☐ "
    },
    code({ text }) {
      return `<pre><code>${escapeHtml(text)}</code></pre>`
    },
    del({ tokens }) {
      return `<s>${this.parser.parseInline(tokens)}</s>`
    },
  },
})

export function markdownToNoteHtml(source: string): string {
  return markdown.parse(source, { async: false }).replace(/>\n+</g, "><").trim()
}

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
}

/** Plain text of a note, one line per block. Workers have no DOMParser. */
export function noteHtmlToText(html: string): string {
  return html
    .replace(/<(br|hr|ul|ol)(\s[^>]*)?\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<\/(p|li|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:lt|gt|quot|#39|nbsp|amp);/g, (entity) => ENTITIES[entity])
    .replace(/\n{2,}/g, "\n")
    .trim()
}
