# Feeds and categories

This is the specification of adding and managing feeds, and of importing articles. The management screen is the "Feeds" tab of "Settings" (`/settings/feeds`).

## Adding a feed

From "+ Add feed" (in the footer of the sidebar, on the settings page, and on Home while there are no feeds), a feed is added by specifying the URL of a site or feed and a category. A feed added from the sidebar is opened once it is added, as when its row is pressed. Added from the other places, the screen stays as it is. The browser's Back or Forward closes the dialog, and the dialogs for editing a feed or a category too. If the dialog was closed while the feed was being added, the feed is still added and the screen that is open stays; if adding fails then, the error is shown as a notice. While a category that no longer exists is open, the dialog starts with "Uncategorized".

1. The entered URL is fetched, and if it can be read as a feed, it is used as is. If it does not start with `http://` or `https://`, `https://` is prepended.
2. If it cannot be read, it is treated as HTML, and the RSS/Atom/RDF URL indicated by `<link rel="alternate">` in the first 512 KB is looked up and fetched.
3. If none is found, the result is "No feed was found at this URL".

- A feed with the same URL cannot be added twice.
- Articles are imported at the same time as the feed is added, and the number imported is shown in a notification.
- When a feed is added while a category is selected on the settings page, that category is selected from the start.

### OPML import

An OPML file can be loaded from the add dialog.

- Items that have `xmlUrl` are added as feeds. URLs that are already added are skipped. An item whose `xmlUrl` is not `http` or `https`, or is longer than 2,048 characters, is left out and not counted.
- Folder names are used as category names. If no category with the same name exists, it is created. A name is cut to 100 characters.
- Character references in a name or URL (`&#39;`, `&amp;`) are read as the characters they stand for.
- Articles are fetched in the background. The screen shows "Added M of N feeds".
- A file can hold up to 1,000 feeds (`OPML_MAX_FEEDS` in `opml.js`), counting the ones already added. A file with more is refused as a whole, and has to be split. Without a limit, one file could keep the fetching of every feed waiting for hours.

### OPML export

"Export OPML", to the right of the heading of the settings page, downloads the added feeds as one OPML file. The file can be loaded into another reader, or back into Naname Reader with "Import OPML".

| Item | Specification |
|---|---|
| File name | `naname-reader-feeds.opml` (`OPML_FILE_NAME` in `api-feeds.js`) |
| Format | OPML 2.0, UTF-8 |
| Categories | One folder per category, holding its feeds. A category with no feeds is left out |
| Uncategorized feeds | Placed at the top level, after the folders |
| Order | The order of the sidebar, for both categories and feeds |
| What is written for a feed | The name (`text` and `title`. The URL of the feed when it has no name), the URL of the feed (`xmlUrl`), and the URL of the site when it is known (`htmlUrl`) |
| What is not written | Articles, read state, bookmarks, the reason of a failed fetch, the settings |
| When there are no feeds | The button is not shown |

## Importing articles

| Item | Specification |
|---|---|
| Automatic fetch | Once 5 seconds after startup, then every 15 minutes. Skipped if the previous fetch has not finished |
| Unchanged feeds | The `ETag` and `Last-Modified` of the last successful fetch are kept per feed and sent as `If-None-Match` and `If-Modified-Since`. On `304 Not Modified` nothing is downloaded or reprocessed, and the fetch counts as a success. A feed whose server sends neither header is downloaded whole each time |
| After a failure | The next automatic fetch of that feed waits 30 minutes (`RETRY_BASE_MS`), doubled on each failure in a row (1 hour, 2 hours, …), 24 hours at most (`RETRY_MAX_MS`). When the answer has `Retry-After` (such as `429` or `503`), the wait is at least that long, 24 hours at most. A success, including `304`, ends the wait. "Refresh all" and the fetch at startup also leave out a waiting feed. `POST /api/feeds/:id/refresh` (not used by the screen) fetches the feed at once |
| Manual fetch | "Refresh all" in the sidebar. Pressing it while fetching does not start another run on top |
| Concurrency | 4 feeds at a time |
| Articles imported per fetch | Up to the first 100 per feed |
| Duplicate detection | Per feed, by the article's `guid` (if absent, `id`, URL, title, in that order). An article saved by its title because its URL could not be resolved is not added again once the URL can be resolved: the saved article gets the URL and keeps its read state, bookmark, and so on. A title used in place of a `guid` is cut at 2,048 characters; an article saved or removed earlier under a longer title is still recognised and not added again. Relative links are resolved against the address the feed was read from, after any redirect |
| `guid` that is too long | When an article to import has a `guid` (or `id`) longer than 2,048 characters (`GUID_MAX_CHARS` in `limits.js`), nothing of that fetch is imported and it counts as failed. Every `guid` is kept for duplicate detection, so a feed that sends huge ones could fill the database and the memory. Later fetches follow "After a failure", and the feed is imported again once the `guid` is corrected. Adding such a feed is refused with the same reason |
| Article URL | Only `http` and `https` are saved (`javascript:` and the like are not made into a link to the original article). Anything else is imported as an article without a URL. The same goes for the address of the site (`site_url`) |
| Deleted articles | Articles deleted after the period for keeping articles has passed, or because the feed took up too much space ("Cleaning up old data" in [operations.md](operations.md)) are not imported again, even if they are still in the feed (the newest 10,000 deleted ones per feed) |
| Already imported articles | Articles that have an image, or for which the image search has been completed as far as the original article's page, are left untouched on the next refresh (the body is not reprocessed on every refresh). This holds for the newest 500 of these articles and the newest 500 deleted ones per feed (`MAX_SETTLED_GUIDS`, 1,000 in all). An older one that is still in the feed is processed again, but not added again |
| Publication time | The date in the feed is used. For a future date, or when there is no date, the fetch time is used |
| Article deletion | Deleted automatically after the period for keeping articles, or when the articles of the feed take up more than 200 MB ("Cleaning up old data" in [operations.md](operations.md)). Deleting a feed deletes all of its articles too |

- A title is treated as text: angle brackets written in it, such as `Vec<T>` or `<div>`, are kept. Only a pair of formatting tags (`<b>…</b>`, `<em>…</em>`, `<code>…</code>` and the like) is taken off, and the title is cut at 1,000 characters before that. Titles saved before 2026-12-27 are not corrected.
- The body is sanitized before it is saved (see [operations.md](operations.md)). About the first 300 characters are kept separately as an excerpt. In the excerpt, and in the text sent for a summary, the end of a paragraph, line, or list item becomes a space, so two sentences do not run together.
- Fetch requests time out after 15 seconds, and responses over 5MB are not accepted. A feed that takes more than 10 seconds or too much memory to read, or whose articles become too long, counts as failed ("Parsing what was fetched" in [operations.md](operations.md)).

### When a fetch fails

The following are tried in order, and if all fail, the error details are saved.

1. If the URL is `http://`, it is retried with `https://`. If that succeeds, the feed's URL is rewritten to `https://`.
   - When the site asked to wait (`429`, `503`, or an answer with `Retry-After`), neither this step nor the next one is done, so that the site is not requested again at once. When it is the `https://` retry that is asked to wait, the next step is not done either. A feed that has never been fetched is still looked up (step 2) on a later failure that does not ask to wait.
2. For a feed that has never been fetched successfully, the feed is looked up again from the site's page. If found, the URL is rewritten. For a feed registered with `https`, only `https` is used for this, also when the address of the site is written with `http`: otherwise someone on the network could put another feed in its place.
3. The reason for the failure (up to 300 characters) is saved. It is cleared on the next success.

A failing feed gets a "!" in the sidebar, and the reason is shown on the settings page and in Analytics.

### Thumbnails and icons

- A thumbnail is looked for in this order: the image information the feed has (Hatena's image, an Atom `<link rel="enclosure">` of an image type, `media:thumbnail`, `media:content`, an `enclosure` whose type is an image or whose URL ends in an image extension), then the first image in the body.
- Articles for which none is found even so are filled in with the OGP image of the original article's page (`og:image`, `twitter:image`). Only the first 512 KB of the page is read, and a `meta` tag longer than 4,096 characters is skipped (`html-tags.js`; the same goes for the `link` tags read for a feed icon). The tags are found by one pass over the text, so that a page crafted with tags that are never closed cannot stall the server. Up to 500 articles per fetch, newest first; even if nothing is found, the article is treated as checked and is not fetched a second time.
- For a feed's icon, the site page's `<link rel="icon">` (if absent, `apple-touch-icon`; if that is absent too, `/favicon.ico`) is checked only once and saved. An icon whose address is not `http` or `https` (some sites put a `data:` placeholder first) is passed over for the next one; one saved that way before is looked for again at the next fetch. When it cannot be loaded, the screen switches to showing the initial letter.

## Categories

- A feed belongs to one category, or to none, in which case it is "Uncategorized".
- A name is up to 100 characters and cannot be duplicated. An empty category with no feeds is allowed.
- Deleting a category moves the feeds in it to "Uncategorized".
- "Uncategorized" is shown only when there are uncategorized feeds. It cannot be renamed or deleted.

## Settings page (feeds)

| Part | Specification |
|---|---|
| Right of the heading | "Export OPML" (only when there is a feed), "+ Add category", and "+ Add feed". At a narrow width they wrap onto the next line |
| Select box | Selects a category. The options are "category name (number of feeds)". The first category at first |
| Right of the select box | "Rename" and "Delete category" for the selected category (not shown for Uncategorized) |
| Feed list | Shows only the feeds of the selected category. Each row has "Edit" (change the name and category) and "Delete" |

A feed row shows the following depending on the situation.

- **Fetch failed: <reason>** — when the last fetch failed.
- **No new articles for 6+ months (latest: <date>)** — when the newest publication date among the imported articles is more than 6 months ago. The number of months is set by `STALE_MONTHS` (`settings.jsx`). Feeds without a single article are excluded.

## API

| Method and path | Description |
|---|---|
| `GET /api/feeds` | Feeds (including the unread count and the time of the latest article), categories, the bookmark count, and whether a fetch is in progress |
| `POST /api/feeds` | Add a feed (`url`, `category_id`) |
| `PATCH /api/feeds/:id` | Change the name or category |
| `DELETE /api/feeds/:id` | Delete the feed and its articles |
| `POST /api/feeds/:id/refresh` | Fetch only that feed |
| `POST /api/refresh` | Fetch all feeds in the background |
| `GET /api/opml` | Export the feeds as an OPML file (a download) |
| `POST /api/opml` | Import OPML (the body is XML) |
| `POST /api/categories` | Add a category |
| `PATCH /api/categories/:id` | Change the name |
| `DELETE /api/categories/:id` | Delete (its feeds go to Uncategorized) |
| `PUT /api/order` | Save the sidebar order (categories, feeds) |
