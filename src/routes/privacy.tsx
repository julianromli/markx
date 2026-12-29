import { createFileRoute } from "@tanstack/react-router"
import type { ReactNode } from "react"

import { PRIVACY_PATH, SUPPORT_EMAIL, publicHead } from "@/lib/site-meta"

const LAST_UPDATED = "December 29, 2026"
const DESCRIPTION =
  "What markx and the markx Chrome extension collect, why, and who processes it."

/**
 * Public privacy policy, linked from the Chrome Web Store listing.
 *
 * Keep it in step with the code: a new permission, third-party service, or
 * stored field needs a matching change here. The root document renders this
 * route outside MarkxProvider, so do not use the workspace store.
 */
export const Route = createFileRoute("/privacy")({
  component: PrivacyPage,
  head: () =>
    publicHead({
      path: PRIVACY_PATH,
      title: "Privacy policy · markx",
      description: DESCRIPTION,
    }),
})

function PrivacyPage() {
  return (
    <main className="container mx-auto max-w-2xl p-4 pt-10 pb-16 text-sm leading-relaxed text-pretty text-ink-muted">
      <a
        href="/"
        className="font-medium text-ink underline-offset-4 hover:underline"
      >
        markx
      </a>
      <h1 className="mt-6 text-2xl font-medium text-ink">Privacy policy</h1>
      <p className="mt-1">Last updated {LAST_UPDATED}</p>
      <p className="mt-6">
        This policy covers the markx web app at markx.app, the markx Chrome
        extension, and the markx MCP server. markx is a board for saving links,
        notes, images, and folders. We use your data to run it, not to advertise
        to you.
      </p>

      <Section title="Chrome extension">
        <p>
          The extension does one thing: it saves the current tab to a folder on
          your markx board. It asks for your agreement before it handles any
          data. It then uses:
        </p>
        <List>
          <li>
            <Term>The current tab.</Term> When you open the extension, it reads
            the tab&rsquo;s address, title, and icon to show you what you are
            about to save. Only the address is sent to markx, and only when you
            choose a folder to save it to.
          </li>
          <li>
            <Term>Your markx sign-in.</Term> A script that runs only on
            markx.app gets a short-lived sign-in token, your account ID, and
            your email address. The extension keeps them in memory only, until
            you close the browser. The token is sent only to markx.app, to load
            your folders and save bookmarks.
          </li>
          <li>
            <Term>Your last-used folder.</Term> Its ID is kept in local storage
            so it can be listed first.
          </li>
        </List>
        <p>
          The extension does not read the content of the pages you visit, and
          does not record your browsing history. Removing the extension deletes
          the data it stored in your browser.
        </p>
      </Section>

      <Section title="Web app">
        <List>
          <li>
            <Term>Without an account,</Term> your board is stored in your
            browser. Links you add are still sent to our server to fetch their
            title and preview.
          </li>
          <li>
            <Term>With an account,</Term> we store your email address and your
            board: folders, links, notes, images, and layout. A copy stays in
            your browser so markx loads quickly and works offline.
          </li>
          <li>
            <Term>Sharing.</Term> Anyone with a share link can see that board,
            and can edit it if you allow editing. Editors who join your board
            can see your email address, and you can see theirs. We count views
            of public boards using a random identifier. Posting a share link
            lets other sites fetch a preview with the board&rsquo;s title, item
            counts, and some of its pictures. They may keep it after you stop
            sharing.
          </li>
          <li>
            <Term>Past payments.</Term> markx is free and no longer takes
            payments. If you bought the former Pro plan, we still hold your plan
            history and payment references.
          </li>
          <li>
            <Term>Connected AI apps.</Term> If you connect an app through the
            MCP server, it can read your board, and change it if you allow that.
            That app&rsquo;s own privacy policy applies to what it receives. You
            can disconnect it at{" "}
            <TextLink href="/connect">markx.app/connect</TextLink>.
          </li>
          <li>
            <Term>Feedback.</Term> If you send feedback while signed in, we
            store your message, any screenshot you attach, your account ID,
            email address, browser and device type, and the type of page you
            sent it from. We use it to improve markx and to reply to you, and
            may use AI tools to read and sort it.
          </li>
          <li>
            <Term>Technical data.</Term> Our servers process IP addresses and
            request logs to deliver the service, limit abuse, and fix errors.
          </li>
          <li>
            <Term>Usage and errors.</Term> We record when someone signs in, adds
            an item (only its type), shares a folder, or connects an AI app, and
            when saving or loading fails. We also record error messages, with
            the browser, device type, and kind of page. These records do not
            include your email address, account ID, the content of your board,
            or links. If your browser sends a Do Not Track or Global Privacy
            Control signal, we record none of this.
          </li>
        </List>
        <p>
          We use cookies to keep you signed in. We do not use advertising or
          analytics cookies, and usage records store nothing in your browser.
        </p>
      </Section>

      <Section title="Who processes your data">
        <p>We share data only with the services needed to run markx:</p>
        <List>
          <li>
            <Term>Cloudflare</Term> for hosting, image storage, logs, and
            delivering sign-in codes and support email.
          </li>
          <li>
            <Term>Neon</Term> for the database, sign-in, sign-in codes, and
            screenshots in feedback.
          </li>
          <li>
            <Term>PostHog</Term> receives the usage and error records described
            above, in the United States. It uses your IP address and browser
            details to make an anonymous ID that changes every day, and does not
            keep the IP address with the records.
          </li>
          <li>
            <Term>Microlink</Term> receives the address of a saved link when we
            need it to fetch a preview.
          </li>
          <li>
            <Term>Google</Term> receives the domain of a saved link to provide
            its icon, and the video ID of a YouTube link to provide its
            thumbnail.
          </li>
        </List>
        <p>
          We also request the pages you save to read their title and preview.
          Your browser may load icons and preview images directly from Google or
          from the saved site, which can then see your IP address. We may also
          disclose data if the law requires it.
        </p>
      </Section>

      <Section title="Limited use">
        <p>
          The use of information received from Google APIs will adhere to the{" "}
          <TextLink href="https://developer.chrome.com/docs/webstore/program-policies/limited-use">
            Chrome Web Store User Data Policy
          </TextLink>
          , including the Limited Use requirements. The same applies to all data
          the Chrome extension handles. In particular, we:
        </p>
        <List>
          <li>use it only to provide and improve saving links to markx;</li>
          <li>
            do not sell it, or use or transfer it for advertising or to decide
            creditworthiness;
          </li>
          <li>
            transfer it only as needed to provide that feature, to comply with
            the law, to protect against abuse, or as part of a merger or sale of
            markx with your prior consent;
          </li>
          <li>
            do not let people read it, unless you agree to that for specific
            data, or it is needed for security or to comply with the law.
          </li>
        </List>
      </Section>

      <Section title="Keeping and deleting data">
        <List>
          <li>
            We keep your account and board until you delete the items or ask us
            to delete your account.
          </li>
          <li>
            We keep feedback until you ask us to delete it. A screenshot is
            deleted once we have dealt with your feedback.
          </li>
          <li>
            Uploaded images are deleted from storage about 7 days after you
            remove them from your board.
          </li>
          <li>
            Data stored in your browser stays there until you clear the site
            data for markx.app.
          </li>
          <li>
            We may keep past payment records for as long as the law requires.
          </li>
        </List>
        <p>
          To get a copy of your data, or to have your account and its data
          deleted, email{" "}
          <TextLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</TextLink>{" "}
          from the email address on your account.
        </p>
      </Section>

      <Section title="Security">
        <p>
          Data sent between your browser and markx is encrypted with HTTPS.
          Uploaded images are private unless you share the board they are on.
        </p>
      </Section>

      <Section title="Changes and contact">
        <p>
          If this policy changes, we will update this page and the date above.
          For questions or requests, email{" "}
          <TextLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</TextLink>.
        </p>
      </Section>
    </main>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 space-y-3">
      <h2 className="text-base font-medium text-ink">{title}</h2>
      {children}
    </section>
  )
}

function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5">{children}</ul>
}

function Term({ children }: { children: ReactNode }) {
  return <strong className="font-medium text-ink">{children}</strong>
}

function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="text-ink underline underline-offset-4">
      {children}
    </a>
  )
}
