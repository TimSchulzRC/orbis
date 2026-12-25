# Orbis for iPhone

A native iPhone app (Expo, React Native) for an Orbis server: the iOS tab bar, navigation bars, menus and sheets, so iOS 26 and later draw them in Liquid Glass. Every workspace of each account is a full copy on the phone (the same `@orbis/sync` replica as in the browser, stored in SQLite), so the app opens and edits offline and syncs when the server is back.

What it does:

- **Home**: what is due, what runs, what changed last
- **Inbox**: everything not sorted yet; a swipe to the right sorts an entry or is done with it, one to the left brings it back tomorrow
- **Browse**: a workspace's pinned pages, unfolding in place, and its types, each with the views made on the web
- **Search**: full text, behind the magnifying glass at the top right of each tab
- **Workspaces**: the switcher at the top left of each tab shows all workspaces or one of them, the same choice on every tab; its menu also starts a new workspace
- **Pages**: path, title, then status, date and other choices as buttons with a menu. An entry one works on (its type has a status or updates) shows the newest update and what is to do before its text, a note starts with the text. The bar at the bottom holds the next step: sort it, write an update, check it off; next to it the pencil, "+" for an entry below and the table of contents
- **Editing**: a tap into the text sets the caret there; a bar above the keyboard writes checkboxes, lists, headings, bold and links, Return goes on with a list
- **Files**: images show in the page, other files open in the app and can be shared
- **New note** from the tab bar's main button (its own round button on iOS 27), **new update** from a page, both as sheets; **Settings** with each server, its account and the sync state of its workspaces, a new workspace on a server of your choice and another server to connect

In every list a swipe to the left offers another day and the trash, a long press shows the page with all actions. Checking off, "tomorrow", sorting and the trash work at once; a line at the bottom takes them back.

## Server

Any Orbis server works as it is, and several at once, as in the desktop app: one account per server, with all its workspaces next to the others. Signing out of a server removes its workspaces from the phone. The app sends no `Origin` header and no cookies: the server takes such a request like one from its own page. The token goes in the `Authorization` header, on the WebSocket as the subprotocol, as in the browser. Sign in with email and password or with a code by email; passkeys and OAuth stay with the server's own web page.

## Run it

On a Mac with Xcode and CocoaPods 1.16 or newer (`brew install cocoapods`):

```bash
cd apps/mobile
bun install
npx expo run:ios                 # the simulator, with Metro for live reload
```

`npx expo run:ios` writes the native project to `ios/` (not in git) from `app.config.ts`. Once `ios/` exists it is not written again: after a change to `app.config.ts`, run `npx expo prebuild --platform ios` first.

With Xcode 27, `expo run:ios` may end with "Simulator app did not open fast enough" after it installed the app, and take Metro down with it. The app is installed: start Metro on its own (`npx expo start`), build with `--no-bundler`, and launch the app from the simulator or with `xcrun simctl launch booted app.orbis.mobile`.

### On your iPhone

1. Xcode → Settings → Accounts: add your Apple ID. A free Personal Team is enough; its apps run for 7 days, then install again.
2. Connect the iPhone by cable and trust the Mac. Turn on Developer Mode on the phone (Settings → Privacy & Security → Developer Mode).
3. Build and install a release build, which carries its JavaScript and runs without the Mac:

   ```bash
   ORBIS_IOS_BUNDLE_ID=com.yourname.orbis ORBIS_IOS_TEAM=<team id> \
     npx expo run:ios --device --configuration Release
   ```

   The bundle id must be one your team may use; with a Personal Team any unused reverse-domain name works. The team id is in Xcode → Settings → Accounts, or open `ios/Orbis.xcworkspace` and choose the team under Signing & Capabilities instead.
4. With a Personal Team, trust it once on the phone: Settings → General → VPN & Device Management.

## Code

- `src/app`: the screens (Expo Router). `(tabs)` holds the four tabs; entry, type and updates pages are shared by all of them. On an entry the page's own bar takes the tab bar's place.
- `src/lib`: the accounts and their replicas (`session.ts`), the SQLite storage (`storage.ts`), HTTP (`api.ts`), languages (`i18n.ts`, German or English like the phone).
- `src/ui`: lists and rows (`list.tsx`, `item.tsx`), the parts of an entry's page (`page.tsx`, `facts.tsx`, `pagebar.tsx`), the Markdown view and its editor, and `actions.ts`: what one does with an entry, the same from a list, a swipe and its page.
- `@orbis/core` and `@orbis/sync` come straight from `packages/` (see `metro.config.js`); the texts are the shared ones in `packages/core/locales`, the app's own under `mobile.*`.

The app has its own dependencies and lockfile: React Native pins its own React, so it is not part of the repository's Bun workspace. `patches/` holds one change to `expo-sqlite`: it no longer searches the app's libraries for an unused extension at every start. After an update of the package, make the patch again (`bun patch expo-sqlite`). When `bun install` replaces `expo-sqlite` and `ios/` exists already, run `pod install` in `ios/` and make a clean build: the pod's SQLite sources are copied in only then ("cannot find 'exsqlite3_…' in scope" otherwise). Checks: `bun run typecheck` here; Biome runs from the repository root. The icons come from `docs/design` with `bun scripts/generate-mobile-icons.ts`.
