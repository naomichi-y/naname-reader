---
name: new-feature
description: The procedure for adding a new feature to Naname Reader or changing the specification of an existing feature. For any request that touches the screen, the API, or the data (such as "add …", "make it possible to …", "change how … behaves"; requests may also arrive in Japanese), always use this skill before writing code, and read the specifications in docs before working.
---

# How to build a new feature

The specification of each Naname Reader feature is collected in `docs/en/` (English) and `docs/ja/` (Japanese, the same content). For a new feature, always read the docs before designing, and update the docs once it is built.
Writing without reading the docs produces something that conflicts with the rules already in place (the shape of URLs, terms, limit values, the measures that keep billing down, and so on).

## 1. Read the docs (always first)

Before opening the code, read in this order.

1. `docs/en/README.md` — the overall structure, the location of the sources, the list of screens and URLs, the terms. Read it every time.
2. The documents related to the feature being built — choose from the table below. If unsure, read everything that seems related.

| What is built | Documents to read |
|---|---|
| Home, tiles, search | `docs/en/home-search.md` |
| Feeds, categories, importing articles, the settings page | `docs/en/feeds.md` |
| The article list, preview, read state, bookmarks | `docs/en/articles.md` |
| Translation, the top and bottom panes | `docs/en/translation.md` |
| Article summaries (Amazon Bedrock) | `docs/en/summary.md` |
| Chat about an article | `docs/en/chat.md` |
| Questions to all articles | `docs/en/ask.md` |
| Recommended feeds | `docs/en/recommendations.md` |
| Analytics, usage totals | `docs/en/analytics.md` |
| Display language, UI text | `docs/en/display-language.md` |
| Theme, colors | `docs/en/theme.md` |
| Login, environment variables, outbound requests, handling of HTML, tables | `docs/en/operations.md` |

After reading, check the following.

- Whether a similar feature already exists. If it does, extend it instead of building a new one.
- Whether the request conflicts with the specification written in the docs. If it does, ask the user which one to follow.
- Whether the docs and the actual code conflict. If you find a conflict, treat the code as correct, tell the user, and fix the docs too.

## 2. Design

Decide in line with the rules in the docs.

- **Terms**: a "feed" is a source, and an "article" is one item of it. The interface text keeps this distinction.
- **URL**: assign a URL to a new screen. Match its shape to the list in `docs/en/README.md`.
- **Existing components**: use the components and appearance that already exist, such as the tile view (`TileView`), tabs, settings rows, and usage tables.
- **Cost**: the LLMs (Amazon Bedrock, the Anthropic API) and the translation engines (Google Cloud Translation, DeepL) are billed by usage. For a feature that increases calls, decide the limit on the number of calls and how records are kept, and tell the user about the added cost.
- **Numeric rules**: make limits on counts, numbers of days, intervals, and the like into named constants.

When the request is ambiguous and what is built would differ greatly depending on the interpretation, ask before building.

Ask the user, and do not decide alone, when the change does any of the following (2026-12-26: a code review found that these had been decided without asking).

- It changes an initial value, or removes a choice from a setting. Ask what an install that is already running should get, and what happens to values already saved.
- It changes which billed service is called, or when, without the user choosing it on the screen.
- It leaves a saved value unusable (a model that left the list, a key that was removed). Ask whether to fall back, stop, or tell the user.

## 3. Implement

The places to touch are usually a combination of the following.

| Change | Place |
|---|---|
| API | `app/server/api-*.js` (by area) |
| Adding a table or column | `app/server/db.js` (make it add itself automatically at startup. Do not break existing data) |
| Functions that call the API from the screen | `app/web/src/api.js` |
| Screen | `app/web/src/*.jsx` (one file per part; the shared components are in `ui.jsx`) |
| URL (`buildPath` / `parsePath`) | `app/web/src/routes.js` |
| Styles | `app/web/src/styles.css` |

Rules to keep.

- When the server fetches an external URL, always use `safeFetch` in `net.js`.
- HTML taken in from outside must always go through `cleanHtml` in `sanitize.js` before it is saved or displayed.
- Write `docs/en/`, `README.md`, code comments, test names, and commit messages in English. Do not write interface text in the code: refer to it by a message ID, `t('area.name')`, and add the English text to `en.js` and the Japanese text to `ja.js` in `app/server/locales/` or `app/web/src/locales/`. Name the ID by what the text is for, following the areas already in the tables, and give a text used for two purposes two IDs.
- **Keep comments to a minimum.** The default is "do not write one". Write one only for a reason without which a later reader would break or misunderstand the code (the reason for a security check, a counterintuitive order or value, a workaround, a mechanism that avoids billing, a "if you change this, change that other place too" note). One line per place.
  - Do not write: explanations that are clear from reading the code or configuration, restatements of names, descriptions at the top of a file, separator headings, history or dates, references to the docs. Specifications and history go in the docs.
  - The same applies to `compose.yaml`, `Dockerfile`, `.env.example`, and tests. A test conveys its content through its name (`test('…')`); do not write comments that trace the steps.
- Descriptive text on the screen (the notes shown under a settings item or under a table) is neither too long nor cut too short. The guide is 3 to 5 sentences per place. Always write: "what it is used for", "how to choose or use it (such as how the fields relate)", "what happens when it is changed", and "the conditions for choosing it (API key, permission)". Do not write that a service costs money or that content is sent to its provider: both are obvious for a service the user chose (2026-12-27: the user asked for these sentences to be removed). The same applies to confirmations and tooltips. The estimated costs on the Analytics page are not affected, and the docs still state what is billed and what is sent where. What is not shown on the screen and goes in the docs is the explanation of how it works (the timing of fetches, internal rules, the fine handling of exceptions). When adding a sentence, first check that it does not overlap with a sentence already there. (2026-12-26: it was pointed out that 7 sentences is too long and that cutting down to 2 sentences is too simplistic)
- Make sure it does not break on narrow screens (720px or less) or in dark mode. Use CSS variables for colors (`--accent`, `--muted`, and so on).
- Do not add changes that were not asked for. If you judged one necessary and added it, always say so in the report.

### Things to check when building (from omissions found in code review)

These are the types of defects found when the whole source was reviewed on 2026-12-26. When writing code of the same shape, check these points.

**Screen (asynchronous processing)**

- After waiting for a response and before applying it to the screen, check "whether the target at the time of the request is still the one displayed" (when articles are selected one after another, the response for the earlier article arrives later). Compare with `requestSeq` for the list and with `selectedIdRef` for an article.
- A request started by a button or key is not sent if it is asked for again while in progress (the double addition by "Load more", the unread count drifting when toggling read).
- A background refetch does not replace the list or position the user is reading. Add only the new items.
- When a feature is removed, search for places that still call its functions or state (the inside of error handling is easy to miss because it is not normally reached).
- When adding a mouse-only operation, also provide a way to do it with the keyboard.

**Server (authentication)**

- Put a security check at the shared entrance, not on each route, and when a route is added confirm that the check applies to it (the same-origin check covered only `/auth`, so `/api` accepted requests from other sites). Exception: the shared check in `auth.js` does not cover `/auth/`, so a new POST route there calls `sameOrigin` itself.
- Count failures before the time-consuming verification (`await`). If counted afterwards, everything sent at the same time proceeds all the way to verification.
- Make sure a number used for invalidation (such as `token_version`) does not return to the same value even after it is recreated.
- When the limit on records held in memory is exceeded, do not delete everything. Discard starting from what is safe to delete.

**Server (billed calls)**

- For processing that sends in parallel, if one fails, do not send the rest. For those already sent, wait for the responses and record the usage.
- Do not send the parts known not to be translated or used (such as code).
- Input that exceeds the limit is split or dropped before sending (do not send it and let it fail).
- Look at why the model stopped (cut off at the output limit, refused) before saving its output. A saved result is reused, so a broken one stays (a summary cut off partway was saved as a normal one).
- When several paths have the same shape (everything that calls `complete` or `stream` in `llm-client.js`: translation, summary, recommended feeds, AI picks, chat), a check that one has is needed in the others too.
- The ID kept in the usage record has the same shape as the key used to look up the rate (the name in the response may have a different shape).

**Server (values coming from outside)**

- A URL that came from outside is narrowed to `http` / `https` only before it is saved (it is passed to links and `window.open`).
- "Check, then register" processing is handled with `INSERT OR IGNORE` and a check of the result, so that it does not break even when requests arrive at the same time.
- A regular expression run on text from outside must not slow down on input that never closes (`<meta\s[^>]*>` on a page of unclosed `<meta ` stopped the server for about a minute). Scan once from the start (`tagsOf` in `html-tags.js`) or limit the length.
- Text that is not HTML (a title) does not go through the processing that removes HTML tags: `Vec<T>` loses `<T>`. Use `toTitle`. Its result is plain text that can still contain tags: show it only as text (React text, `escapeHtml`), never as HTML.
- When a tag is allowed in `cleanHtml`, make every attribute of it that holds a URL absolute (`srcset` of `<source>` was left relative and pointed at the reader's own domain).
- Processing that fetches an outside site on a schedule sends the validators it was given (`ETag`, `Last-Modified`), waits longer after each failure, and follows `Retry-After`.

**Settings (initial values, upgrades, values that depend on each other)**

Found in the code review of 2026-12-26, after "Do not use" became the initial value of the LLM model and the translation engine.

- When one setting makes another unusable (LLM model "Do not use" → translation engine LLM), save the dependent setting as off too. Only hiding it at read time brings it back, and bills again, when the first setting is turned on later for another purpose.
- A setting read during a long job (the model while the chunks of a body are translated) is read once at the start and passed along. Reading it again for each step breaks or mixes the result when the setting changes midway.
- When a saved value can no longer be used, do not switch to another value or turn the feature off silently. Show on the settings screen that it became unusable, and which value it was.
- A scheduled call to an outside service (a model list, a price list) runs only while the service is in use. An install that does not use the service has no credentials, and would show and log a failure forever.
- Initial values that relate to each other must agree (the display language started as English while the translation language started as Japanese).
- When an initial value changes, write down in the docs what an existing install gets, and add a test that starts from a database with data in it (`db.test.js`).

**Screen (empty states, shared layouts)**

Found on 2026-12-27.

- A screen with no data shows the next thing to do, with its button, not only "there is nothing" (Home with no feeds).
- When the text or layout of a part is changed, search for the other screens of the same shape and change them together (the header row of Home was shortened and the one of Recommended feeds was left).
- In development mode a saved file is live at once. Save related changes together and do not leave a broken state for long.
- Hooks go before any early return, and a changed screen is opened or covered by its E2E test: the build and the unit tests pass even when the screen is blank (a hook placed after an early return blanked the settings page).

**Screen (modals, lists that load in pages, messages)**

Found in the review of the screens on 2026-12-30.

- Something that opens over the screen (a modal) has a decided answer for the browser's Back, Forward and a reload, and an E2E test for it. The Back gesture of a phone is the usual way to close one (the full-text modal of a tile stayed open while the screen behind it changed).
- A message that can appear while a modal dialog is open is drawn inside that dialog: everything outside it is inert and under its backdrop, so it can be neither read nor closed there.
- An operation that walks through a list (a key, a next button) goes on past the last item that is loaded when there is more to load (`j` stopped at the 50th article).
- An error does not go away by a timer: a long reason takes longer to read than any fixed time. Only the result of a successful action may.
- A `title` on a row whose text can be cut off shows the full text. A hint goes after it, not in its place.
- A new screen is added to the list in `narrow.spec.js` that opens every screen at 390px and checks that nothing scrolls sideways. "Does not break on narrow screens" was already a rule here when a table of Analytics pushed the page sideways: the test is what keeps it.

## 4. Verify

- For what was decided as specification, add tests to `app/test/`. If an existing specification was changed, fix the corresponding tests too (which file checks what is in "Tests" in `docs/en/README.md`).
- Run the tests and confirm that all pass. How to run them is in "Tests" in `README.md`. Always replace outbound requests with stubs; tests do not go out to the network.
- Confirm that the build passes. There is no Node.js on the host, so do it with Docker.
- When SQL is added, try it against real data inside the running container, with the database opened read-only.
- Once the tests and the build pass, apply the change to the running app without waiting for confirmation. The procedure depends on `APP_ENV` in `.env` (`CLAUDE.md`). In production mode (including when it is not set), rebuild the container with `docker compose up -d --build app` (the code is baked into the image, so nothing appears on the screen until it is rebuilt). In development mode (`development`), the change is applied the moment it is saved, so do not rebuild (rebuild only when dependencies or the `Dockerfile` were changed). In both, after applying, confirm the startup with `docker compose logs --tail 5 app`, and write in the report that the change was applied. If the tests do not pass, do not apply it.
- When a screen or form is added, also add an E2E test (`app/e2e/`) that goes through that operation. Server-only tests cannot find defects that depend on how the headers and cookies added by the browser are handled (2026-12-26: a defect where the setup screen's form got a 403 because of the `Origin: null` the browser sends was missed by unit tests alone).
- A test sets the settings it depends on itself, and does not rely on an initial value (changing one initial value broke 8 tests).
- When a defect is fixed, add a test that reproduces the defect, and confirm that it fails with the code before the fix (a test that merely passes will not reveal the next breakage).
- When you cannot actually open the screen to check it, write in the report that it was not checked.

- **Do not narrow the width of components placed on the settings or Analytics pages.** Elements directly under `.page-body` are centered, so putting `max-width` or `margin` on the component itself shifts it away from the left edge of the heading. Narrow the input fields or rows inside it instead (2026-12-26: the account form and the passkey list were misaligned).
- **Pages built by the server (login-related) have the same appearance as the app's screens.** Use `page()` in `auth-page.js`, and match the colors to the same values as `styles.css`.
- **When a screen is added, take a screenshot and check it by eye.** Even if the tests pass, a misalignment does not show.

## 5. Update the docs (always last)

Once the feature is built, fix the docs as part of the same work, in both `docs/en/` and `docs/ja/`. Every change to one is made to the other too, so the two keep the same files, sections, tables, and values. If only the code is changed and the docs are left as they were, the next reader will believe the old specification.

- Rewrite the relevant parts of the related documents. Do not forget the numbers, the URLs, and the API lists.
- When a new group of functionality has formed, add a document to both `docs/en/` and `docs/ja/` and add it to the list in each `README.md`.
- When a new screen is added, add it to "Screens and URLs" in `docs/en/README.md`.
- When an environment variable or table is added, add it to `docs/en/operations.md`, `.env.example`, and `compose.yaml`.
- Write `docs/en/` in plain English and `docs/ja/` in plain, polite Japanese (the desu/masu style), matching the existing documents (rules in tables, a short reason where one exists).

## 6. Report

- Write what has become possible, starting from how it looks on the screen.
- List the points you decided yourself (limit values, the scope covered, and so on) and the points you added without being asked.
- Write what was checked and what was not checked separately.
- List the names of the docs documents that were updated.
