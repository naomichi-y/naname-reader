# Article list and reading

This is the specification of the "All articles", category, feed, bookmark, and "Recently read" screens. The list is on the left, and a preview of the selected article is on the right.

## List

| Item | Specification |
|---|---|
| Order | Newest publication time first |
| Count | 50 at a time. The next page is fetched as "older than this article", so the position does not shift even if articles are marked as read along the way |
| Content shown | Title, excerpt from the beginning, feed name, time elapsed since publication, thumbnail, bookmarked mark (★) |
| "Unread only" | A toggle in the header. The choice is saved in the browser. Not on the bookmark screen or on "Recently read" |
| "Mark all read" | Marks all unread articles in the displayed scope (all / category / feed) as read at once, after a confirmation. Not on "Recently read" |

When a feed fetch finishes, newly added articles are added to the list. The list is not replaced, so the articles added with "Load more" and the reading position remain.

Articles are deleted automatically once the "Keep articles for" period in the settings (90 days at first) has passed since they were taken in, whether read or unread. The oldest articles of a feed that takes up more than 200 MB are deleted too. Bookmarked articles are not deleted ("Cleaning up old data" in [operations.md](operations.md)).

When articles are selected one after another, only the last selected article is shown (even if the response for an earlier selection arrives later, it does not replace it). "Load more" does not add twice even if it is pressed again while loading.

## Opening an article

Pressing an article in the list opens it in the preview on the right.

1. The article is marked as read.
2. If there is a URL of the original page and the full text has not been fetched yet, the text is extracted from the original page and saved (using Readability). While fetching, "Fetching full text…" is shown.
3. If the full text could not be fetched, or the page takes too long to read or its HTML after sanitizing is too long ("Parsing what was fetched" in [operations.md](operations.md)), the content that was in the feed is shown.
4. At first, only the original is shown. Choosing "Show {language} translation" with the icon below the title shows the translation in the translation language (see [translation.md](translation.md)).

The fetched full text is saved, and the saved copy is used from then on.

### Icons below the title

| Icon | Action |
|---|---|
| Expand | Opens the full text of the original article in a large modal |
| External link | Opens the original article in a new tab |
| Copy | Copies the URL of the original article to the clipboard. When pressed, it changes to a check mark for 1.5 seconds only |
| Summary | Opens or closes the summary in the translation language below the title ([summary.md](summary.md)) |
| Chat | Opens or closes the chat panel about the article at the bottom right ([chat.md](chat.md)) |
| Translation (a line-drawn icon of a character next to the letter "A") | Switches between "Show {language} translation" and "Show original only". Original only at first. It is not colored |
| Bookmark | Adds to or removes from the bookmarks |

Below the title, the preview shows the feed name, the author when the article has one, and the date and time of publication. The full-text modal shows the same line below its title.

The top of the full-text modal of the original article also has the icons for opening the original article in a new tab, copying the URL, summary, chat, translation, and bookmark. Articles opened from a tile on Home or in search can also be bookmarked here. When the full text could not be fetched, the feed content is shown with a note saying so. For articles without a URL of the original page, the open icon and the URL copy are not shown.

The toolbar has "Mark as read / Mark as unread". On narrow screens (720px or less), where the list is not beside the article, "← Back to list" is also shown, with "‹ Prev" and "Next ›", which open the neighbouring article of the list as `k` and `j` do ("Keyboard shortcuts" below). Each is disabled when there is no article on its side, and both are while the open article is not in the list (opened from a link, or left out by "Unread only"). "Fetching full text…" is shown on a row of its own below them, so that the buttons do not move. The focus stays on the button that was pressed, and moves to the other one when that button becomes disabled, so the keyboard can go on.

## Read and unread

- Opening an article marks it as read. It can be marked as unread again from the preview toolbar or with the `m` key. Opening an article that is already read records the time again, as read one at a time (`article`). "Mark as read", pressed by hand on an open article that is unread, records the time too. The time of reading of an article read one at a time is the time it was last opened or last marked this way, whichever is later. A failure to record a reopening is not reported: the article keeps its earlier time. Recording a reopening never makes an unread article read: the screen decides it from what it loaded, which can be older than a "Mark as unread", so the server leaves an unread article as it is. The preview shows such an article as read until it is loaded again, while the list and the unread counts show it as unread. Marking it as unread there makes the preview show it as unread. The counts are not raised a second time: when a toggle finds the article already in that state (also after it was changed in another tab), the screen loads the counts again instead.
- How an article became read is recorded on the article (`read_by`): `article` when it was marked one at a time (by opening it, or with "Mark as read"), `list` when it was marked with "Mark all read". Marking it as unread clears it. Recommended feeds ([recommendations.md](recommendations.md)) and the AI picks on Home ([home-search.md](home-search.md)) use only the `article` ones.
- For articles that were read before this was recorded, it is decided once at startup (`db.js`): articles sharing exactly the same read time are `list` ("Mark all read" gives every article the same time), and the others are `article`.
- The sidebar shows the unread count for each feed, each category, and all articles. The unread counts are updated every 60 seconds (every 3 seconds while fetching).

## Bookmarks

- Toggled with the icon below the title or the `b` key.
- `/bookmarks` lists the bookmarked articles, whether read or unread.
- Removing a bookmark on the bookmark screen does not remove the article from the list on the spot. This is so that it can be added back after a mis-press.
- "Remove all" in the heading of the bookmark screen removes every bookmark at once, after a confirmation that shows the count. The articles themselves are kept. The list becomes empty and the open article is closed. It cannot be pressed when there are no bookmarks.
- An article whose bookmark was removed is again subject to the automatic deletion of old articles ([operations.md](operations.md), "Cleaning up old data").

## Recently read

`/history` lists the articles that were opened, the last one read first. It is opened from "Recently read" in the sidebar, which shows no count.

| Item | Specification |
|---|---|
| Articles | The ones read one at a time (`read_by` is `article`; "Read and unread" above). Articles read with "Mark all read" are not listed, because they were not necessarily read. An article opened after that is listed |
| Order | Newest time of reading first (`read_at`) |
| Count | 50 at a time, as in the other lists; the next page is fetched as "read before this article". There is no limit on the total: an article stays until it is deleted |
| Content shown | The same as the other lists, with the time elapsed since it was read ("Read 5 minutes ago"; "Read just now" in the first minute) in place of the time since publication. The articles are not dimmed, since all of them are read |

- An article opened from this list moves to the top, and shows its new time of reading, the next time the list is loaded, not on the spot, so that the list does not move while it is read. `j` / `k` and "Load more" work as in the other lists.
- Marking an article as unread takes it out of the list the next time the list is loaded. It stays until then, showing the time since publication, so that a mis-press can be undone.
- Nothing new is saved: the list is read from the read state of the articles. It therefore follows the automatic deletion of old articles ([operations.md](operations.md), "Cleaning up old data"), and starts with the articles opened before this screen existed.
- When a feed fetch finishes, nothing is added to this list.

## Keyboard shortcuts

Available when the focus is not in an input field.

| Key | Action |
|---|---|
| `j` / `k` | Open the next article / the previous article. On the last article of the list, `j` loads the next 50 (the same as "Load more") and opens the first of them |
| `v` | Open the original article in a new tab |
| `m` | Toggle read and unread |
| `b` | Toggle the bookmark |
| `?` | Show the list of these keys |

The list is a dialog that also opens from "Keyboard shortcuts" in the account menu. Besides the keys above it shows Alt + ↑ / ↓, which reorders the sidebar ([README.md](README.md), "Sidebar"). While it is open the other keys do nothing, so that the list behind it does not move. It closes with Esc, with its "Close" button, by pressing outside it, and with the browser's Back or Forward (it has no URL and no entry in the history, so those change the screen behind it). `?` does nothing while another dialog or a menu is open. When the list was opened from the account menu, closing it puts the focus back on the button of that menu (on a narrow screen the sidebar stays open behind the list). While the dialog of a feed or a category is open, none of the keys above act on the list behind it.

## API

| Method and path | Description |
|---|---|
| `GET /api/articles` | List. `feed_id`, `category_id` (`none` for uncategorized), `unread=1`, `bookmarked=1`, `history=1` (the articles read one at a time, newest time of reading first; `unread` is ignored), `before`, `limit` (max 200) |
| `GET /api/articles/:id` | The article's body, translation, summary (`summary`), and whether it is already in the translation language (`same_language`; false until the original language is known) |
| `POST /api/articles/:id/read` | Set read / unread (`read`). Records that it was read one at a time. Sent again for an article that is already read, it records the new time. With `reopened` true (the screen recording an opening), an unread article is left unread. Returns the time of reading (`read_at`; null when the article is unread afterwards) and whether the article went from unread to read or back (`changed`); the screen changes its unread counts only then, and loads them again otherwise |
| `POST /api/articles/:id/bookmark` | Set the bookmark (`bookmarked`) |
| `POST /api/bookmarks/clear` | Removes every bookmark. Returns the number removed (`changed`) |
| `POST /api/articles/:id/fulltext` | Fetch the full text from the original page and save it |
| `POST /api/articles/:id/translate` | Translate (the full text if `full` is true). The response is `application/x-ndjson`, one JSON object per line: `{ "title": … }` and `{ "html": … }` (the whole translation so far, each time it grows), then `{ "article": … }` with the saved article, or `{ "error": … }`. Failures found before the engine is called (no engine, no full text) are ordinary JSON errors (400) |
| `POST /api/articles/:id/summarize` | Summarize ([summary.md](summary.md)) |
| `GET /api/articles/:id/chat`, `POST /api/articles/:id/chat` | The saved chat of the article, and asking a question ([chat.md](chat.md)) |
| `POST /api/mark-read` | Mark all unread articles in the given scope as read at once. Records that they were read with "Mark all read" |
