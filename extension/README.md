# markx Chrome extension

Save the current tab into a folder on your markx board.

## Install

The extension is not on the Chrome Web Store yet.

1. Download the `markx-extension` zip from the
   [latest release](https://github.com/julianromli/markx/releases/latest) and
   extract it to a folder you will keep.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click "Load unpacked" and select the extracted folder.
4. Open the extension and agree to the data notice.
5. Open https://markx.app and sign in.

Manual installs do not update automatically. To update, replace the folder's
contents with a newer release and click reload in `chrome://extensions`.

## Load a development build

1. From the repo root: `bun run extension:build`
2. Open `chrome://extensions`, enable Developer mode, and "Load unpacked"
   → select `extension/dist`.
3. Open the extension and agree to the data notice.
4. Sign in to markx in the browser (https://markx.app, or your local dev
   server). Opening the app once lets the content script capture a session
   token.
5. To point the extension at a local server, right-click the icon → Options
   and set the base URL to `http://localhost:3000`.

Keyboard shortcut: `Cmd+Shift+S` (macOS) or `Ctrl+Shift+S` (Windows/Linux).

## Data consent

The popup asks for agreement before the extension handles any data. Until
then it does not read the tab, register the content script, or call markx.
If the extension starts handling new data, update the notice in `popup.tsx`
and `/privacy`, and bump `CONSENT_VERSION` in `src/lib/config.ts` so users are
asked again.

## Auth

The markx app uses SameSite=Lax first-party cookies on `/api/auth`. Those
cookies are not sent from a `chrome-extension://` origin, and this project
does not change cookie SameSite (that would affect the main app).

The extension instead uses the existing Bearer JWT path:

- A content script on the configured markx origin fetches
  `/api/auth/token` (same-origin, cookies work) for a Neon Auth JWT,
  falling back to the `set-auth-jwt` header on `/api/auth/get-session`.
  Better Auth's opaque `session.token` is not a JWT and is not used.
- API calls to `/api/extension/*` send `Authorization: Bearer <jwt>`.
  The Worker verifies it with the Neon Auth JWKS, the same way
  server functions already do.
- The session is kept in `chrome.storage.session`, so it is never written to
  disk and is gone after a browser restart. The next popup open tries to
  restore it through the same refresh path as an expired token, and asks the
  user to sign in if that fails.
- The JWT is short-lived (~15 minutes). On a 401 the popup asks the
  background to refresh once: it tries `/api/auth/token` from the
  service worker, then asks any open markx tab to recapture same-origin.
  A fetch from `chrome-extension://` may not attach SameSite=Lax
  cookies, so a worker 401 is not treated as signed out. A markx tab
  also recaptures the JWT on focus or visibility. Storage is cleared
  only when a markx tab (or the content script) confirms signed out,
  not on a network error.

## Chrome Web Store build

Run one command from the repository root to build the store bundle and zip archive:

```bash
bun run extension:build:store
```

This command builds `extension/dist` with the store manifest (`MARKX_EXTENSION_TARGET=store`), verifies that no `localhost` hosts or remote scripts are present, and creates `extension/markx-extension-0.4.0.zip` with `manifest.json` at the zip root.

To return to a local dev build (with `localhost` host permissions and the Options base-URL override), run `bun run extension:build`.

### Permission justifications (Chrome Web Store form)

- `storage`: Keeps the signed-in session token, account ID, and email in memory (`chrome.storage.session`), and stores the data consent and last-used folder in `chrome.storage.local`.
- `activeTab`: Reads the URL, title, and favicon of the active tab only when the user clicks the extension icon or uses the keyboard shortcut to save a bookmark.
- `scripting`: Registers and injects the bundled content script (`content.js`) on `https://markx.app/*` to capture and refresh the same-origin authentication JWT in already-open markx tabs.
- `https://markx.app/*` (host permission): Allows API requests to `https://markx.app/api/extension/*`, same-origin JWT capture on `https://markx.app/*`, and locating an open markx tab during sign-in or token refresh.

`tabs` is not requested: `activeTab` covers the current tab when the popup opens, and `https://markx.app/*` covers querying open markx tabs. All scripts, styles, icons, and fonts are bundled locally in the extension package with no remote code.

## Production

The Worker must be deployed with the new `/api/extension/*` routes and
CORS for `chrome-extension://` origins before a production install will
work. Chrome Web Store listing and extension IDs are not part of this
change.
