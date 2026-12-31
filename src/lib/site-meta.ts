export const SITE_URL = "https://markx.app"
export const SITE_NAME = "markx"
export const SITE_TAGLINE =
  "The spatial bookmark board for designers and builders"
export const SITE_TITLE = `${SITE_NAME} · ${SITE_TAGLINE}`
export const SITE_DESCRIPTION = `${SITE_TAGLINE}. Drop links, notes, images, and folders onto an infinite canvas. Free and open source.`
/** Bump `v` when the image changes: social apps cache previews by URL. */
export const OG_IMAGE_URL = `${SITE_URL}/og.png?v=2`
/** Source code, issues, and the contributing guide. */
export const REPO_URL = "https://github.com/julianromli/markx"
/** The extension's Chrome Web Store listing. */
export const EXTENSION_DOWNLOAD_URL =
  "https://chromewebstore.google.com/detail/markx/fgbgbjhjeplbjnhlphippmmpcoalhddj"
/** Support inbox. Sign-in codes are sent from this address too. */
export const SUPPORT_EMAIL = "faiz@markx.app"
/** Public policy page; its URL is on the Chrome Web Store listing. */
export const PRIVACY_PATH = "/privacy"

/** Title and description for search results and for link previews. */
export function titleMeta(title: string, description: string) {
  return [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
  ]
}

/**
 * Head of a page that search engines may index. List its path in
 * `public/sitemap.xml` too. Private pages use `privateHead`.
 */
export function publicHead(page: {
  path: string
  title: string
  description: string
}) {
  const url = new URL(page.path, SITE_URL).href
  return {
    meta: [
      ...titleMeta(page.title, page.description),
      { property: "og:url", content: url },
    ],
    links: [{ rel: "canonical", href: url }],
  }
}

/**
 * Head of a page that must stay out of search results. It has no canonical
 * URL: one that points at another page contradicts `noindex`.
 */
export function privateHead(title: string = SITE_NAME) {
  return {
    meta: [
      ...titleMeta(title, SITE_DESCRIPTION),
      { name: "robots", content: "noindex" },
    ],
  }
}

/** schema.org data for the home page. */
export const SITE_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      alternateName: "markx.app",
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      inLanguage: "en",
    },
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      image: OG_IMAGE_URL,
      applicationCategory: "ProductivityApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      isAccessibleForFree: true,
      license: `${REPO_URL}/blob/main/LICENSE`,
      sameAs: [REPO_URL],
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
  ],
}
