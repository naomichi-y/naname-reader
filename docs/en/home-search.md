# Home and search

These are the screens that lay out articles as tiles. Home and the search results share the display component (`TileView`).

## Home (`/`)

Articles from the last 1 day (within 24 hours) are laid out as tiles, newest first. The period can be changed in the settings.

| Item | Specification |
|---|---|
| Article range | Publication time within the chosen period. Up to 300 (`HOME_MAX_ARTICLES` in `api-articles.js`); when there are more, the older ones are left out |
| Period | Chosen in "Period" under "Home" in the "General" tab of the settings, from the last 1, 2, 3, or 7 days (`HOME_DAYS_CHOICES` in `settings.js`). 1 day at first, also for an install that is already running. It is saved as soon as it is chosen (`home_days` in `settings`), and applies the next time Home is opened |
| Categories | Chosen in "Categories" under "Home" in the "General" tab of the settings, with one checkbox per category and one for "Uncategorized" (shown while there are uncategorized feeds). Only articles of the checked categories are laid out. Every category is checked at first, also for an install that is already running, and a category added later starts checked. It is saved as soon as it is changed, and applies the next time Home is opened. All articles, the lists of categories and feeds, and search are not affected |
| Order | Newest publication time first |
| Refresh | Refetched when the screen is opened and when a feed fetch finishes. Refetching changes neither the reading position nor the number of tiles laid out |
| While feeds are being fetched | The articles already saved are shown. When there is none to show, the screen says "Fetching articles…" in place of "No recent articles.", and looks again every 3 seconds until an article arrives |

- The heading shows only "Home", without the number of days.
- The categories left out of Home are saved, not the ones shown (`home_hidden_categories` in `settings`: category IDs, and `"none"` for Uncategorized). This is why a new category is shown without anything being saved.
- The limit of 300 is counted after the categories are left out.
- Deleting a category removes it from the saved list. Its feeds move to "Uncategorized" and follow the checkbox of "Uncategorized".
- With every checkbox off, Home is empty.
- While there are no feeds at all, "Latest" shows a short guide in place of "No recent articles.", with two buttons: "+ Add feed" opens the dialog for adding a feed, and "Import OPML" opens the file chooser and imports the chosen file ([feeds.md](feeds.md)). With feeds but no articles in the period, "No recent articles." is shown.
- Below the heading there are two tabs, "Latest" (the articles above) and "AI picks" (below), in the same form as the tabs of the settings. Home always opens with "Latest"; the choice is not saved. While no LLM model is chosen ([summary.md](summary.md)), the tabs are not shown, and Home is only the latest articles. Until the settings have loaded, the row of the tabs is left empty, so that the tiles do not move when the tabs appear.

## AI picks (`/recommended`)

The LLM chooses, from the unread articles, the ones close to the articles opened recently. They are laid out as the same tiles as Home, best match first.

| Item | Specification |
|---|---|
| When it runs | Only when "Choose articles" ("Refresh" from the second time) is pressed. Opening the screen does not call the LLM (because each time is billed) |
| Based on | The same articles as recommended feeds: the latest 50 that were marked as read one at a time, and at least 5 ("Articles the suggestion is based on" in [recommendations.md](recommendations.md)) |
| Chosen from | Unread articles published in the last 7 days (`CANDIDATE_DAYS` in `recommend-articles.js`), without the categories left out of Home. The newest 200 (`MAX_CANDIDATE_ARTICLES`). The period of Home is not used, because one day often leaves too few |
| Number chosen | Up to 24 (`MAX_PICKS`). Fewer when few articles match |
| What is sent | The title (up to 200 characters) and the feed name of each article. The body is not sent. They go to the provider of the chosen model. Tags in a title, and a feed named by its URL, are handled as for recommended feeds ([recommendations.md](recommendations.md)) |
| Summary | The LLM writes 3 or 4 sentences in the same call as the choice: which topics were opened lately, then which topics the chosen articles cover. It is written from the titles and feed names alone, in the translation language ([translation.md](translation.md)), as for summaries. It is kept as plain text on one line, up to 600 characters (`MAX_SUMMARY_CHARS`), and shown in a box between the row of the button and the tiles. There is none when no article was chosen, when the LLM gave none, when none of the chosen articles is shown any more, and for a result saved before the summary existed (until the next choice) |
| Storage | The IDs and the summary of the last result are saved (`article_recommendations` in `settings`) and shown the next time. Choosing again replaces them. A failure leaves them as they were |
| After the choice | An article that was read stays, dimmed. A deleted article, and one whose category was left out of Home later, are not shown |
| Above the tiles | One row: the button, the number of unread articles to choose from, and at the right end the time of the last choice ("Last updated"). A one-sentence explanation is shown above the row only until the first choice is made |
| While choosing | The button is disabled and shows "Choosing…". A request made meanwhile waits for the one in progress, so the LLM is called once. If the screen is opened again, it asks every 3 seconds and waits |
| When the button is disabled | Fewer than 5 opened articles, or no unread article to choose from |
| When no LLM model is chosen | The tabs are not shown (above). The screen opened by its URL asks to choose a model |

- The LLM answers with a JSON object: the numbers given to the articles (`picks`) and the summary (`summary`). Numbers that were not sent and repeated ones are dropped. An answer that is only the array of numbers is accepted too, without a summary. The numbers are read apart from the summary, so a summary that is cut off or is not valid JSON leaves the choice without a summary and does not fail it.
- The summary describes the choice at the time it was made, and is shown as it was saved until the next choice. It stays in the language it was written in after the translation language is changed (that language is saved with it, and marks the text on the screen), and it still mentions the topics of chosen articles that are no longer shown (deleted, or in a category left out of Home later), as long as at least one chosen article is shown.
- The titles and feed names are chosen by the publishers of the subscribed feeds. A title written as an instruction can therefore change what the summary says, if the model follows it in spite of being told not to. It cannot add markup or a link, because the summary is plain text. This is accepted: preventing it would mean not letting the LLM write text at all.
- The summary adds to the output tokens of each choice (about a hundred); the number of calls does not change.
- The browser loads the image of a tile from the site of the article. A publisher that gives every article its own image URL can therefore tell which of its articles were shown here. It learns nothing about the articles of other feeds. This is accepted: preventing it would mean copying every image to the server.
- Errors are the same as for recommended feeds ("LLM call" in [recommendations.md](recommendations.md)). Having no unread article to choose from is also 400, without calling the LLM.
- Each call is recorded in `summary_calls` with the kind `recommend_articles`, failures included ([analytics.md](analytics.md)).

## Tiles

A tile shows the image, title, feed name, and time elapsed since publication. If there is no image, the excerpt from the beginning is shown. Read articles are shown dimmed.

- The minimum tile width is 340px, and the number of columns changes with the screen width. On narrow screens there is 1 column.
- On mouse hover, a tile is enlarged by 5% and gets a shadow. It is not enlarged on touch devices or when the OS is set to reduce motion.
- Pressing a tile opens the full-text modal of the original article on the spot (the same one that "Expand" in the article preview opens; [translation.md](translation.md)). The opened article becomes read, and the tile also takes the read appearance. When tiles are pressed one after another, only the last pressed article is opened.
- While the modal is open, the URL is the one of the tiles with `/articles/<article ID>` at the end ("Screens and URLs" in [README.md](README.md)), so the article can be opened again from a link or a browser bookmark. Closing the modal returns to the tile layout and to the URL of the tiles. The browser's Back also closes the modal and stays on the tiles (the modal has an entry of its own in the history; closing it with × or Esc steps back over that entry).
- A reload while the modal is open, or opening its URL, shows the tiles with the modal of that article over them. When the URL is opened directly, closing the modal leaves the tiles, and Back from there leaves Naname Reader as it would have from the link. If the article no longer exists, the tiles are shown with an error and the URL becomes the one of the tiles.
- Forward to the entry of a modal that was closed does not open it again: it stays on the tiles.

### Automatic loading

- At first only 24 tiles are laid out, and scrolling to just before the end (600px) adds the next 24.
- The data is received all at once at the start, and only the number of tiles laid out on the screen is increased in steps.

## Search (`/search/<query>`; for a query made only of dots, `/search?q=<query>`)

Searches for articles. The results are the same tiles as Home, newest first.

- The input field is below the logo in the sidebar (it is not placed on the search results screen). On narrow screens, it is used by opening the menu. Enter runs the search.
- Only articles containing all of the space-separated terms match (AND search). The first 5 terms are used, up to 100 characters in total.
- Matching is partial and does not distinguish upper and lower case of Latin letters.
- The maximum number of results is 200.

The search covers the title, the translated title, the excerpt from the beginning (about 300 characters), the author, and the feed name. The whole article body is not covered. This is because the body is saved as HTML, so searching it as is would also match the text of tags.

## API

| Method and path | Description |
|---|---|
| `GET /api/home` | Returns `{ days: { articles }, articles }`. `days.articles` is the period in use |
| `GET /api/home/recommended` | The saved AI picks: the time (`at`; null if never chosen), the number of opened articles used (`based_on`), the number of articles chosen from (`candidates`), the summary (`summary`; an empty string when there is none) and the language it was written in (`summary_language`; null for a result saved without it), the articles (`articles`, the same shape as Home), the number of opened articles that would be used now (`opened`), the minimum (`min_opened`), the number of unread articles that can be chosen from now (`available`), the period in days (`days`), and whether a choice is in progress (`running`) |
| `POST /api/home/recommended` | Has the LLM choose, saves the result, and returns the same content as `GET` |
| `GET /api/settings` | The period of Home (`home_days`) and the choices (`home_days_choices`). The categories and whether each is shown on Home (`home_categories`: `{ id, name, shown }`; Uncategorized has the `id` `"none"` and the `name` `null`) |
| `PUT /api/settings` | Changes the period of Home (`home_days`). A value that is not among the choices is 400. `home_hidden_categories` (a list of category IDs and `"none"`) replaces the categories left out of Home. A list with an ID that does not exist is 400 |
| `GET /api/search?q=<query>` | Returns `{ articles }`. Empty if the query is empty |
