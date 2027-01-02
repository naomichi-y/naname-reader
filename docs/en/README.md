# Naname Reader specification

Naname Reader is a personal reader for reading the articles of RSS/Atom feeds in one place.
This directory holds the specification of each feature. When you change the code, update the relevant document as well.
The same content in Japanese is in [../ja/](../ja/README.md). Always update both when a document changes.

## List of documents

| Document | Content |
|---|---|
| [home-search.md](home-search.md) | Home (tile view, AI picks) and article search |
| [feeds.md](feeds.md) | Registering and managing feeds and categories, taking in articles |
| [articles.md](articles.md) | The article list and reading, read state, bookmarks, full-text view |
| [display-language.md](display-language.md) | Display language (the language of the UI text) |
| [theme.md](theme.md) | Theme (the color scheme of the UI) |
| [translation.md](translation.md) | The translation language setting, and translating articles |
| [summary.md](summary.md) | Summarizing articles (LLM), and the LLM model setting |
| [chat.md](chat.md) | Chat about the open article (LLM), saved for each article |
| [ask.md](ask.md) | Questions to all the saved articles (LLM), answered with links to the articles used |
| [recommendations.md](recommendations.md) | Recommended feeds (the LLM suggests feeds from the articles opened recently) |
| [analytics.md](analytics.md) | Analytics (feeds, translation, AI features) |
| [operations.md](operations.md) | Login, environment variables, deployment, security rules |

## Architecture

```
Browser ── app (Node.js, 127.0.0.1:3100) ── SQLite (/data/naname-reader.db)
                                         ├─ Feeds and original articles of each site
                                         ├─ LLM (a model on Amazon Bedrock, Claude on the Anthropic API, or a model on the OpenAI API. Summarization, and translation by an LLM)
                                         └─ Translation engines (Google Cloud Translation, DeepL. Only when chosen)
```

- `compose.yaml` runs only `app`. It listens on `127.0.0.1` over HTTP; serving it over HTTPS on a domain is outside this repository.
- `app` is a server built with Hono, and serves both the API (`/api/...`) and the built UI (a React + Vite SPA).
- The data is a single SQLite file, placed in the Docker volume `app_data`.

### Where the source is

| Path | Role |
|---|---|
| `app/server/index.js` | Startup, serving the screen, starting the scheduled jobs |
| `app/server/api-feeds.js` | API: feeds, categories, OPML |
| `app/server/api-articles.js` | API: articles, Home, search, bookmarks, the articles read recently |
| `app/server/api-ai.js` | API: summaries, chat, questions to all articles, translation, recommendations, usage, deleting saved translations, summaries, and chats |
| `app/server/api-settings.js` | API: settings, model lists, connection tests |
| `app/server/db.js` | Definition of the tables, and the migration that adds columns |
| `app/server/feeds.js` | Discovering and fetching feeds, saving articles |
| `app/server/fulltext.js` | Fetches the page of the original article for its body text |
| `app/server/parse.js`, `parse-worker.js`, `parse-tasks.js` | Parsing feeds, pages, and OPML files in a worker thread, with limits on the time and the memory ([operations.md](operations.md)) |
| `app/server/split-html.js` | Splitting the body text for translation (runs in the worker) |
| `app/server/limits.js` | The limits on the length of a URL, a title, an author, and a category name |
| `app/server/thumbnails.js` / `favicons.js` | Filling in thumbnails and feed icons |
| `app/server/html-tags.js` | Finding the tags of one kind in a fetched page, in one pass (used by the two above and to find the feed of a site) |
| `app/server/cleanup.js` | Cleaning up old articles and usage records |
| `app/server/opml.js` | Reading and writing OPML |
| `app/server/translate.js` | Choosing the translation engine, recording and aggregating usage |
| `app/server/translate-llm.js`, `translate-google.js`, `translate-deepl.js` | The call for each translation engine |
| `app/server/llm-client.js` | The client for the LLM (Amazon Bedrock, the Anthropic API, the OpenAI API). Shared by summarization, translation by an LLM, and chat (which receives the answer as a stream). Bedrock is called in the form of the Messages API or with the Converse API, depending on the model. The list of models is also fetched here, from Bedrock and the Anthropic API |
| `app/server/connection-test.js` | "Test" in the settings (checks the LLM model and the translation engine by actually calling them once) |
| `app/server/settings.js` | The settings that can be changed in the UI (display language, translation language, translation engine, LLM model, the period of Home, the categories left out of Home, the number of articles used for recommended feeds, the period for keeping articles) |
| `app/server/i18n.js`, `app/server/locales/` | Text the server returns, by message ID, one table per language (`en.js`, `ja.js`) |
| `app/server/pricing.js` | The unit prices for the estimated cost (taken from the AWS price list. Google Cloud Translation and DeepL use fixed values) |
| `app/server/summarize.js` | Summarization by an LLM and recording usage |
| `app/server/chat.js` | Chat about an article: asking the LLM as a stream, saving the conversation, recording usage |
| `app/server/ask.js` | Questions to all articles: the search terms, the search, asking the LLM, saving the conversation |
| `app/server/recommend.js` | Recommended feeds: asking the LLM, checking the suggested feeds, saving the result |
| `app/server/recommend-articles.js` | AI picks on Home: choosing the unread articles to send, asking the LLM, saving the result |
| `app/server/llm-usage.js` | Recording the LLM calls |
| `app/server/auth.js` | Login (ID and password, passkeys) |
| `app/server/auth-page.js` | The look of the pages built by the server (login and so on) |
| `app/server/reset-account.js` | The command that deletes the account (when you forget the password) |
| `app/server/net.js` | The shared code for fetching external URLs safely |
| `app/server/sanitize.js` | Sanitizing the HTML taken in |
| `app/web/src/App.jsx` | The app as a whole: the location shown, and loading and updating the data |
| `app/web/src/sidebar.jsx`, `app/web/src/feed-sorting.js` | The sidebar, and reordering feeds and categories |
| `app/web/src/article-list.jsx`, `app/web/src/article-preview.jsx`, `app/web/src/reader-dialog.jsx` | The article list, the preview, and the full-text dialog |
| `app/web/src/panes.jsx`, `app/web/src/article-actions.jsx` | The panes of the original and the translation, and the buttons of an article (summary, bookmark, and so on), shared by the preview and the dialog |
| `app/web/src/chat.jsx` | Chat about an article |
| `app/web/src/ask.jsx` | Questions to all articles |
| `app/web/src/home.jsx` | Home, the AI picks, and the search results |
| `app/web/src/recommendations.jsx` | Recommended feeds |
| `app/web/src/analytics.jsx` | Analytics |
| `app/web/src/settings.jsx`, `app/web/src/general-settings.jsx`, `app/web/src/account.jsx` | Settings: the tabs and Feeds, General, and Account |
| `app/web/src/feed-dialogs.jsx` | The dialogs that add and edit a feed |
| `app/web/src/ui.jsx`, `app/web/src/icons.jsx` | The components and icons shared by the screens |
| `app/web/src/store.js`, `app/web/src/language.js`, `app/web/src/format.js` | The state shared by the screens, the settings of the translation language, and the formatting of values |
| `app/web/src/routes.js` | The mapping between the location shown and the URL (building and parsing) |
| `app/web/src/api.js` | The functions that call the API from the UI |
| `app/web/src/i18n.js`, `app/web/src/locales/` | UI text, by message ID, one table per language (`en.js`, `ja.js`) |
| `app/web/src/styles.css` | Styles |
| `app/test/` | Tests (see "Tests" below) |
| `app/e2e/` | E2E tests (Playwright. See "E2E tests" below) |

## Screens and URLs

The UI is a single-page app, and the location shown is expressed by the path of the URL. Reloading or going back returns you to the same location.

| URL | Screen |
|---|---|
| `/` | Home |
| `/recommended` | Home, showing the AI picks |
| `/search/<search term>` | Search results. When the search term consists only of dots, such as "." or "..", it is `/search?q=<search term>` (if it is put in the path, the browser interprets it as the parent level and removes it) |
| `/feeds` | All articles |
| `/feeds/<feed ID>` | The articles of a feed |
| `/categories/<category ID>`, `/categories/none` | The articles of a category (`none` is Uncategorized) |
| `/bookmarks` | Bookmarks |
| `/history` | Recently read |
| `/ask` | Ask your articles |
| `/recommendations` | Recommended feeds |
| `/analytics`, `/analytics/translate`, `/analytics/summary` | Analytics (feeds, translation, AI features) |
| `/settings`, `/settings/feeds`, `/settings/account` | Settings (General, Feeds, Account. The tabs are in this order, and the one opened first is General) |

- In an article list, when an article is open, `/articles/<article ID>` is appended to the end (example: `/feeds/articles/12`).
- On Home, the AI picks, the search results, and "Ask your articles", the same is appended while the full-text modal of a tile (or of a cited article) is open (`/articles/12`, `/recommended/articles/12`, `/ask/articles/12`, `/search/<search term>/articles/12`; for a search term of only dots, `/search?q=<search term>&article=12`). Opening such a URL shows the tiles with the modal of that article over them ("Tiles" in [home-search.md](home-search.md)).
- `/articles/<article ID>` was once the URL of an article in "All articles". It now opens the article over Home.
- The X feature has been removed. The former `/x…` opens as "All articles", `/settings/x` as "General" in the settings, and `/analytics/feeds` as "Feeds" in Analytics.

## Sidebar

From the top, it shows the logo (pressing it goes to Home), the search field, Home, All articles, Bookmarks, Recently read, Ask your articles and Recommended feeds (both only while an LLM model is chosen; [recommendations.md](recommendations.md)), and the categories and feeds.
The footer has "Refresh all", "+ Add feed" (it opens the dialog for adding a feed from any screen, with the category that is open already chosen, and the feed that was added is then opened; [feeds.md](feeds.md)), and the account menu (Analytics, Settings, Keyboard shortcuts, Log out). The button of the account menu shows the profile icon, or the first letter of the ID when none is set ([operations.md](operations.md)).

- Feeds and categories can be reordered by dragging. Dropping a feed onto another category moves it to that category.
- With the keyboard, placing the focus on a row and pressing Alt + ↑ / ↓ moves it by one within the same group (a feed within the same category, a category among the categories). Moving to another category is done by editing the feed.
- For a category, grab the category name and drop it anywhere in the group of another category (the category name and the feeds in it). When brought from below, it goes before that category; when brought from above, after it (dropping it on the adjacent category swaps them). The target group is colored, and a line appears on the side where it will go. "Uncategorized" is always last, and dropping onto it puts the category just before Uncategorized.
- When you bring the pointer close to the top or bottom edge of the sidebar while dragging, the list scrolls automatically.
- Items that have not been reordered come after the reordered ones, in name order.
- A category that has feeds has a button before its name that collapses it (hides its feeds) and opens it again. The row of the category stays, with its unread count, and still takes a feed dropped on it. Which categories are collapsed is kept in the browser, so it is separate for each browser, and every category starts open. A collapsed category whose feed is open is marked as the place that is open. The state of a category is forgotten once it has no feeds (it was deleted, or its last feed left), so that a feed put into it later is not hidden; a browser that was not open then forgets it the next time it loads the feeds.
- Hovering the row of a feed or a category shows its full name (a long name is cut off in the row), with the hint for reordering on the line below. "Uncategorized" cannot be reordered, so it shows only its name.
- At a screen width of 1100px or less, the sidebar becomes a drawer and is opened with the ☰ button. At 720px or less, the article list and the preview are shown one at a time, switching between them.

## While loading

| What has not arrived | What is shown |
|---|---|
| The content of a screen | "Loading…", only once it has taken 0.3 seconds (the article list stays blank, also when the load fails). A load that ends sooner shows no message, because it would only flash |
| The feeds | No text that depends on them: not that there is no feed or no article, and the heading of a feed or a category stays blank until its name is known ("Mark all read", which asks with that name, cannot be pressed until then) |
| The settings | The place of what depends on the LLM model ("Ask your articles" and "Recommended feeds" in the sidebar, the tabs of Home) is kept empty, so that nothing below it moves. It closes up when no model is chosen |

## Notices

The result of an action that has no place of its own on the screen (a feed was added, an OPML file was imported, a request failed) is shown in a notice at the bottom center of the screen (at the top on a narrow screen while the chat panel is open, which takes up the bottom). Only one is shown at a time, and a new one replaces it. While a modal dialog is open (the full-text modal, or adding or editing a feed), the notice is shown inside that dialog, because the rest of the screen cannot be pressed then; when the dialog is closed, a notice that is still there moves back to the screen.

| Kind | How it goes away |
|---|---|
| Result (not an error) | By itself after 5 seconds, or when pressed |
| Error | Stays until it is pressed (it has a × button), so that a long reason can be read to the end. It also goes away when it is no longer true: when another screen or list is opened or "Unread only" is changed, or when the same action (the same request to the server, such as a bookmark of that article, "Load more" or saving a setting) succeeds afterwards. A failure to mark an article as read on opening it is not reported once another screen is open. It is announced as an alert |

## Tests

The specification is kept as tests in `app/test/`. How to run them is in `README.md` at the repository root.

| File | What it checks | Corresponding document |
|---|---|---|
| `routes.test.js` | The mapping between screens and URLs | "Screens and URLs" in this document |
| `api.test.js` | The whole API (lists, filtering, Home, search, categories, sort order, OPML, display language, translation language, translation engine, LLM model, deleting the saved translations, summaries and chats, the chat of an article (the saved conversation, the questions that are refused), how an article became read, the articles read recently, recommended feeds, and so on) | "API" in each document |
| `feeds.test.js` | Discovering feeds, taking in articles, titles, unchanged feeds (`304`), the behavior and the wait on failure | [feeds.md](feeds.md) |
| `thumbnails-favicons.test.js` | How thumbnails and icons are found | [feeds.md](feeds.md) |
| `db.test.js` | That a new install starts with no LLM model and no translation engine, and that an install that already has feeds keeps the former initial values. That an account created before the profile icon existed is kept. That articles read before the way of reading was recorded are sorted into "one at a time" and "mark all read". That a conversation with all articles saved before its questions had an ID is kept | [operations.md](operations.md), [summary.md](summary.md), [translation.md](translation.md), [articles.md](articles.md), [ask.md](ask.md) |
| `cleanup.test.js` | The conditions for deleting old articles and usage records, the limits on the size of a feed and on the records of deleted articles, and that deleted articles are not taken in again | [operations.md](operations.md) |
| `opml.test.js` | Reading OPML, and writing it (the order, escaping, that the written file can be read back) | [feeds.md](feeds.md) |
| `translate.test.js` | How the translation engine is chosen and how each engine is called, the target language, automatic detection of the source language, the rules for splitting and sending, passing on the translation so far, recording usage and the estimated cost | [translation.md](translation.md) |
| `summarize.test.js` | How the LLM model and the provider are chosen, fetching the lists of Bedrock, Anthropic, and OpenAI models, the content sent to Bedrock (the form of the Messages API, the Converse API) and to the Anthropic API and the OpenAI API, the handling of a refusal, recording usage | [summary.md](summary.md) |
| `chat.test.js` | Article chat: what is sent as a stream to Bedrock (the Messages API shape, the Converse API), the Anthropic API and the OpenAI API, the turns sent with a question, saving the conversation, answers that are not saved (cut off, refused, empty), recording usage, deletion with the article | [chat.md](chat.md) |
| `ask.test.js` | Questions to all articles: the two calls, the search (the order, short words, Japanese, the period), the excerpts, the turns sent, the saved sources, the conditions under which the LLM is not called, failures, recording usage | [ask.md](ask.md) |
| `recommend.test.js` | Recommended feeds: which articles and feeds are sent, checking the suggested feeds, the hidden feeds, the conditions under which the LLM is not called, failures, recording usage | [recommendations.md](recommendations.md) |
| `recommend-articles.test.js` | AI picks on Home: which articles are sent, reading the answer, the summary, which saved articles are shown, the conditions under which the LLM is not called, failures, recording usage | [home-search.md](home-search.md) |
| `connection-test.test.js` | The results and failure reasons that "Test" in the settings returns, recording to usage | [summary.md](summary.md), [translation.md](translation.md) |
| `pricing.test.js` | The rules for taking unit prices from the price list, the defaults when they cannot be taken | [analytics.md](analytics.md) |
| `i18n.test.js` | Message IDs missing from or unused in the language tables, and tables that do not match each other, the display language setting | [display-language.md](display-language.md) |
| `auth-password.test.js` | Login (the handling when not logged in, the setup code, registration, verification of the cookie, the return destination, protection against brute force, changing the ID and the password, the profile icon, deleting the account, missing configuration) | [operations.md](operations.md) |
| `no-login.test.js` | Opening without login (`NO_LOGIN_HOSTS`): which hosts, requests through a proxy, requests from another site, the account staying behind the login | [operations.md](operations.md) |
| `passkey.test.js` | Passkeys (registration and verification, login, rejecting a reused response, required user verification, the limit, renaming, deletion). Instead of a device, the test creates a key and signs with it | [operations.md](operations.md) |
| `parse.test.js` | That a document that takes too long is given up on without stopping the server, that the next one is read, and that a feed whose articles become too long is refused | [operations.md](operations.md) |
| `net.test.js` | Fetching external URLs (rejecting internal networks, redirects, limits) | [operations.md](operations.md) |
| `sanitize.test.js` | Sanitizing the HTML taken in | [operations.md](operations.md) |

- They run on the standard test runner of Node.js. No additional packages are used.
- They create the database in a temporary directory. They do not touch the live data.
- All communication to the outside (each site, Amazon Bedrock, Anthropic, OpenAI, Google, DeepL) is replaced, and nothing goes out to the network.
- The API tests check by actually starting the server. They wait for the automatic fetch right after startup, so the whole run takes about 10 seconds.
- They cover only the server-side processing and the URL mapping. The operation of the UI is checked by the E2E tests below.
- The test names are the sentences of the specification as they are. When you change the specification, fix the corresponding tests as well.

### E2E tests

The tests that check the UI by operating it in a real browser (Chromium) are in `app/e2e/`. They run on Playwright, and how to run them is in `README.md` at the repository root.

| File | What it checks | Corresponding document |
|---|---|---|
| `sidebar-sort.spec.js` | Reordering in the sidebar (categories, feeds, moving to a category, automatic scrolling while dragging, reordering with the keyboard), collapsing a category | "Sidebar" in this document |
| `reading.spec.js` | Home, the lists of categories and feeds, opening an article, the line of the feed name, the author and the time of publication in the full-text modal, read state, bookmarks, "Recently read", search, URLs, the URL of the full-text modal of a tile (opening it, a reload, an article that no longer exists) and the browser's Back while it is open, `j` at the end of the listed articles, notices, the full names in the sidebar, the list of keyboard shortcuts, "+ Add feed" in the sidebar (the added feed is opened; a dismissed dialog and Back while adding) | [articles.md](articles.md), [home-search.md](home-search.md), [feeds.md](feeds.md) |
| `settings.spec.js` | Adding, changing, and deleting categories and feeds on the settings page, and downloading the OPML export. Choosing and removing the profile icon, and deleting the saved translations and summaries | [feeds.md](feeds.md), [operations.md](operations.md), [translation.md](translation.md) |
| `split.spec.js` | Changing the split of the top and bottom panes, that "Show translation" is not carried over to another article, the close button of the translation pane, and the note on a translation that was cut partway | [translation.md](translation.md) |
| `translation-only.spec.js` | "Show translation only": hiding the original, keeping the choice for the next article and after a reload, the reading position, the full-text dialog, while translating and on failure, an article without text, the keyboard focus, which parts are marked with the translation language, a narrow screen | [translation.md](translation.md) |
| `translate-progress.spec.js` | Showing the translation as it is made, in the preview and in the full-text dialog: the title and the paragraphs so far, the scrolling of the two panes meanwhile, a failure and a broken connection partway, and the reading position with "Show translation only" | [translation.md](translation.md) |
| `llm-choice.spec.js` | That the summary and translation icons are hidden while nothing is chosen, and that choosing a model and an engine in the settings shows them. The message for a model that can no longer be used, and the order of the choices in the General tab | [summary.md](summary.md), [translation.md](translation.md) |
| `chat.spec.js` | Article chat: the icon and the panel in the preview and in the full-text dialog, the saved conversation, staying open on the next article, moving the panel by dragging, sending a question and showing the answer or the failure, no icon while no LLM model is chosen, deleting the saved chats in the settings, a narrow screen; an answer in progress when the panel is closed and opened again, a broken connection, the focus and the shortcuts, scrolling up, the Enter of an input method | [chat.md](chat.md) |
| `ask.spec.js` | Questions to all articles: the saved conversation, the titles of the cited articles, opening a cited article (its URL, a reload, Back), sending a question and showing the answer or the failure, an answer in progress while another screen is open, clearing, no LLM model chosen, a narrow screen | [ask.md](ask.md) |
| `recommendations.spec.js` | The recommended feeds screen: the saved result, "Add", hiding a feed and showing it again, the disabled search button, the screen with no LLM model chosen, a narrow screen | [recommendations.md](recommendations.md) |
| `home-recommended.spec.js` | AI picks on Home: the tabs and their URLs, the saved result and its summary, choosing, the disabled button, no LLM model chosen, a narrow screen | [home-search.md](home-search.md) |
| `loading.spec.js` | What is shown before the feeds, the settings, a list, or an article arrives: no message that turns out to be wrong, not even for a moment, and no "Loading…" for a short load | "While loading" in this document |
| `display-language.spec.js` | That changing the display language switches the UI text | [display-language.md](display-language.md) |
| `theme.spec.js` | That choosing a theme from the color samples switches the color scheme on the spot, and that it remains after reloading | [theme.md](theme.md) |
| `narrow.spec.js` | The drawer sidebar on a narrow screen, switching between the list and the preview, the buttons for the previous and the next article, the tables of Analytics, that no screen scrolls sideways at 390px (every screen is opened; add a new screen to its list) | "Sidebar" in this document, [articles.md](articles.md), [analytics.md](analytics.md) |
| `auth-password.spec.js` | Setup, login, logout, changing the ID and the password (starts the server with no account, and registers with the code shown in the log). Registering, logging in with, renaming, and deleting a passkey (attaches a virtual authenticator to the browser, and opens the app at `localhost`) | [operations.md](operations.md) |
| `no-login.spec.js` | Opening without login: no setup or login screen, no "Log out" and no "Account" tab, and login on a host that is not listed | [operations.md](operations.md) |
| `server.spec.js` | That the test server starts on another port when the chosen one was taken in the meantime | — |
| `fixtures.js` | Shared preparation (the data, a logged-in page) | — |
| `server.js` | Starts the test server on a free port | — |

| Item | Rule |
|---|---|
| Server and data | Start a server for each test, and put the same data into a database in a temporary directory. Tests do not affect each other |
| Login | Put a test account into the database, and set a signed cookie directly |
| Communication to the outside | Make the feed URLs internal addresses, so that fetching is always rejected |
| LLM model and translation engine | Claude Sonnet 5.6 on Amazon Bedrock and LLM are chosen in the data (`chooseLlm`), so that the icons are shown |
| Translation, summarization, chat, recommended feeds, and AI picks | Not called. If the UI tries to call the API (`…/translate`, `…/summarize`, `POST …/chat`, `POST /api/ask`, `POST /api/recommendations`, `POST /api/home/recommended`), that test fails (to avoid charges). `chat.spec.js` answers `POST …/chat` in the browser, so the question never reaches the server, `ask.spec.js` does the same for `POST /api/ask`, and `translate-progress.spec.js` does the same for `…/translate` |
| Screen width | 1280px (a width at which the sidebar is always shown). Only the narrow-screen tests use 390px |

- When you change the operation or the text of the UI, fix the corresponding E2E tests as well.
- For pull requests, GitHub Actions (`.github/workflows/test.yml`) runs both the unit tests and the E2E tests.
- The actions the workflows use (this one and `publish.yml`, which publishes the image: [operations.md](operations.md)) are pinned to commits in the lockfile `.github/workflows/actions.lock`. Do not edit it by hand. When you add, remove, or upgrade a `uses:` line, run `gh actions-lock` at the repository root (install it once with `gh extension install github/gh-actions-lock`) and commit the workflow and the lockfile together. `gh actions-lock --verify` checks that the lockfile is up to date, and the `Verify actions.lock` job runs the same check on every pull request. The unit tests and the E2E tests start only after it passes. Dependabot (`.github/dependabot.yml`) opens a pull request once a week when an action has a new version, and updates the lockfile in it.
- "Engineering" in the data has 40 feeds, long enough not to fit on one screen (`ENGINEERING_FEEDS`). This is to check reordering when the drop target is off screen.

- A server is started for each test, and fixed data is put into a database in a temporary directory. The live app and its data are not touched.
- Login is done by setting a signed cookie directly. Only `auth-password.spec.js`, however, actually operates the setup and login screens (to check the processing that depends on the headers the browser adds).
- The translation and summarization APIs are not called. If the UI tries to call them, that test fails.
- The record (trace) of a failed test is written inside the container and disappears when the run ends. To keep it locally, add `-v "$PWD/e2e-results":/out -e E2E_OUTPUT_DIR=/out` to the command you run (it is written to `e2e-results/`).
- The version of the Playwright image is kept the same as `@playwright/test` in `app/package.json`. To upgrade it, change three places: `app/package.json`, `.github/workflows/test.yml`, and the commands in `README.md`.
- CI (GitHub Actions) does not connect to external services, so no secrets need to be set. When an E2E test fails, the record is kept for 7 days as an artifact named `e2e-results`.

### Screenshots

`README.md` shows three animations in `docs/images/`. They are captured by hand from the running app, with the theme set to Midnight. The display language is English and the translation language is Japanese. To replace one, save the new image under the same file name.

| File | Screen |
|---|---|
| `screenshot-chat.gif` | Animation: opening the chat on an article in the preview, sending a question, and showing the answer as it is written |
| `screenshot-summary.gif` | Animation: opening an article from Home in the full-text dialog and creating its summary |
| `screenshot-translation.gif` | Animation: choosing a feed, opening an article in the full-text dialog, and showing the Japanese translation below the original |

## Terms

| Term | Meaning |
|---|---|
| Feed | The source that delivers articles (RSS/Atom) |
| Article | One item taken in from a feed |
| Category | A grouping of feeds. A feed that is not in any category is "Uncategorized" |
