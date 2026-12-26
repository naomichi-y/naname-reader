# Home and search

These are the screens that lay out articles as tiles. Home and the search results share the display component (`TileView`).

## Home (`/`)

Articles from the last 1 day (within 24 hours) are laid out as tiles, newest first. The period can be changed in the settings.

| Item | Specification |
|---|---|
| Article range | Publication time within the chosen period. Up to 300 (`HOME_MAX_ARTICLES` in `index.js`); when there are more, the older ones are left out |
| Period | Chosen in "Period" under "Home" in the "General" tab of the settings, from the last 1, 2, 3, or 7 days (`HOME_DAYS_CHOICES` in `settings.js`). 1 day at first, also for an install that is already running. It is saved as soon as it is chosen (`home_days` in `settings`), and applies the next time Home is opened |
| Categories | Chosen in "Categories" under "Home" in the "General" tab of the settings, with one checkbox per category and one for "Uncategorized" (shown while there are uncategorized feeds). Only articles of the checked categories are laid out. Every category is checked at first, also for an install that is already running, and a category added later starts checked. It is saved as soon as it is changed, and applies the next time Home is opened. All articles, the lists of categories and feeds, and search are not affected |
| Order | Newest publication time first |
| Refresh | Refetched when the screen is opened and when a feed fetch finishes. Refetching changes neither the reading position nor the number of tiles laid out |

- The heading shows only "Home", without the number of days.
- The categories left out of Home are saved, not the ones shown (`home_hidden_categories` in `settings`: category IDs, and `"none"` for Uncategorized). This is why a new category is shown without anything being saved.
- The limit of 300 is counted after the categories are left out.
- Deleting a category removes it from the saved list. Its feeds move to "Uncategorized" and follow the checkbox of "Uncategorized".
- With every checkbox off, Home is empty.

## Tiles

A tile shows the image, title, feed name, and time elapsed since publication. If there is no image, the excerpt from the beginning is shown. Read articles are shown dimmed.

- The minimum tile width is 340px, and the number of columns changes with the screen width. On narrow screens there is 1 column.
- On mouse hover, a tile is enlarged by 5% and gets a shadow. It is not enlarged on touch devices or when the OS is set to reduce motion.
- Pressing a tile opens the full-text modal of the original article on the spot (the same one that "Expand" in the article preview opens; [translation.md](translation.md)). The opened article becomes read, and the tile also takes the read appearance. When tiles are pressed one after another, only the last pressed article is opened.
- Opening the modal does not change the URL, and closing it returns to the tile layout.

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
| `GET /api/settings` | The period of Home (`home_days`) and the choices (`home_days_choices`). The categories and whether each is shown on Home (`home_categories`: `{ id, name, shown }`; Uncategorized has the `id` `"none"` and the `name` `null`) |
| `PUT /api/settings` | Changes the period of Home (`home_days`). A value that is not among the choices is 400. `home_hidden_categories` (a list of category IDs and `"none"`) replaces the categories left out of Home. A list with an ID that does not exist is 400 |
| `GET /api/search?q=<query>` | Returns `{ articles }`. Empty if the query is empty |
