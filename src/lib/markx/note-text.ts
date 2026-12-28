const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
}

/** Put "- " or "1. " before each list item, by the list it sits in. */
function markListItems(html: string): string {
  /** Open lists, innermost last: the next number, or null for bullets. */
  const lists: Array<number | null> = []
  return html.replace(
    /<(\/?)(ul|ol|li)(\s[^>]*)?>/gi,
    (tag: string, slash: string, name: string, attributes = "") => {
      if (name.toLowerCase() === "li") {
        if (slash) return tag
        const number = lists.at(-1)
        if (number == null) return "- "
        lists[lists.length - 1] = number + 1
        return `${number}. `
      }
      if (slash) {
        lists.pop()
        return tag
      }
      const start = /\sstart="?(\d+)/i.exec(attributes)
      lists.push(name.toLowerCase() === "ol" ? Number(start?.[1] ?? 1) : null)
      return tag
    }
  )
}

/** Plain text of a note, one line per block. Workers have no DOMParser. */
export function noteHtmlToText(html: string): string {
  return markListItems(html)
    .replace(/<(br|hr|ul|ol)(\s[^>]*)?\/?>/gi, "\n")
    .replace(/<\/(p|li|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:lt|gt|quot|#39|nbsp|amp);/g, (entity) => ENTITIES[entity])
    .replace(/\n{2,}/g, "\n")
    .trim()
}
