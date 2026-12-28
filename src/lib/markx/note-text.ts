const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
}

/** Plain text of a note, one line per block. Workers have no DOMParser, so no DOM here. */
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
