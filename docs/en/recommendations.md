# Recommended feeds

Naname Reader asks the LLM to suggest feeds that are not subscribed to yet, from the articles opened most recently. The screen is "Recommended feeds" in the sidebar (`/recommendations`).

## Usage

Press "Search for recommended feeds". The LLM model chosen in the settings ([summary.md](summary.md)) suggests feeds, the server checks each one, and the feeds that passed the check are listed with a short description of each.

| Item | Specification |
|---|---|
| When it runs | Only when the button is pressed. Opening the screen does not search (because each search is billed) |
| The row of the button | The button reads "Search for recommended feeds" before the first search and "Refresh" after it. Next to it is the number of opened articles that will be used, and at the right end the time of the last search ("Last updated: …"), the same layout as "AI picks" on Home ([home-search.md](home-search.md)) |
| Storage | The result of the last search is saved (`feed_recommendations` in the `settings` table) and shown as is the next time the screen is opened. A new search replaces it. A failed search leaves it as it was |
| While searching | The button is disabled and shows "Searching…". A search requested while one is in progress waits for it, so the LLM is called once. If the screen is opened again during a search, it waits for that search by asking every 3 seconds (`RECOMMENDATION_POLL_MS`) without starting another |
| One feed in the list | The icon of the site, the name of the feed (a link to the site, when its URL is known), the URL of the feed, a one-sentence description of what the feed covers, up to 3 of its recent articles, "Add", and "Hide" |
| "Hide" | Moves the feed to the hidden feeds ("Hidden feeds" below). Not shown for a feed already subscribed |
| "Add" | Opens the "Add feed" dialog ([feeds.md](feeds.md)) with the URL filled in. The category is chosen there |
| A feed already subscribed | Shows "Added" instead of the button. This follows the feed list, so it also changes when the feed is deleted |
| When no LLM model is chosen | "Recommended feeds" is not shown in the sidebar. The screen opened by its URL asks to choose a model, and has no button |
| Sample articles | The first 3 articles in the feed (`SAMPLE_ARTICLES`), each with its title, its date, and a thumbnail, linking to the original article in a new tab. The date is written the same way as on a tile of Home ("3 days ago", or the date once 30 days have passed); an article for which the feed gives no date, and a result saved before dates were kept, shows none. They are taken from the feed fetched for the check and saved with the result; they are not saved as articles. The thumbnail is looked for in the same order as for a registered article ([feeds.md](feeds.md)): the image information of the feed, the first image in the body, and, only when neither exists, the OGP image of the original article's page (one fetch per such article, through `safeFetch`). An article for which none is found shows a frame that says "No image"; an image that was found but cannot be loaded by the browser shows "Image could not be loaded" |
| Language of the description | The translation language ([translation.md](translation.md)), as for summaries |

## Hidden feeds

A feed that is not wanted is hidden with "Hide", and is not recommended again. The hidden feeds are listed at the bottom of the screen, under "Hidden feeds (count)". The list is closed at first, and is not there while nothing is hidden.

| Item | Specification |
|---|---|
| One feed in the list | The icon, the name (a link to the site, when its URL is known), the URL of the feed, and "Show again". The feed hidden last comes first |
| "Show again" | Takes the feed out of the list. If it is in the saved result, it appears there again at once, without a search |
| Keyboard | After "Hide" or "Show again", the focus moves to the same button of the next feed, or of the previous one when there is no next one. After a click it does not move. When none is left, it moves to the heading of the hidden feeds, or to the page when that is gone too |
| Storage | The `hidden_feeds` table. There is no limit on the number, and a hidden feed stays hidden until it is taken out |
| What the LLM is told | The name and the URL of up to 300 hidden feeds, the ones hidden last (`MAX_HIDDEN_SENT`), with the instruction not to recommend them. They add to the input tokens of a search |
| When the LLM suggests one anyway | It is not shown. A feed counts as hidden when its URL is the same, or when both the site and the name are the same (the RSS and the Atom feed of one site; `http` or `https` and a trailing `/` in the URL of the site make no difference). Another feed of the same site with a different name is still shown, and so is a feed already subscribed, unless it was hidden itself |
| When every feed found is hidden | The screen says so, instead of saying that none could be confirmed |
| Adding a hidden feed | Hiding affects only the recommendations. The feed can still be added with "Add feed" |

## Articles the suggestion is based on

| Item | Rule |
|---|---|
| Target | Articles that were marked as read one at a time (by opening them, or with "Mark as read"). Articles read with "Mark all read" are not used, because they were not necessarily read ("Read and unread" in [articles.md](articles.md)) |
| Number | The latest articles by the time they were read, up to the number chosen in the settings ("Number of articles" below; 50 at first) |
| Minimum | 5 articles (`MIN_ARTICLES`). With fewer, the button is disabled, and the API returns 400 without calling the LLM |
| What is sent | The title of each article (up to 200 characters) and the name of its feed. The body is not sent |
| Subscribed feeds | The name of up to 300 feeds (`MAX_SUBSCRIBED`), and the origin (`https://hostname`) of the site, or of the feed when the site is not known, so that they are not suggested. The rest of the URL is not sent, because the URL of a private feed can hold a secret. A feed without a title is named by its URL, so a URL in the name of a feed is cut in the same way. Such a URL can have a space in it, so the words after it are left out up to the last one that contains `?`, `=`, `&`, or `/` |
| Tags in a title | The lists are sent inside tags such as `<read_articles>`. In a title or the name of a feed, the `<` of these tags is sent as `‹`, so that an article cannot close the list and pass its text off as instructions. Other angle brackets, such as `Vec<T>`, are sent as they are |

- Articles deleted after the period for keeping articles ([operations.md](operations.md)) are no longer counted.
- The titles and the feed names are sent to the provider of the chosen model (Amazon Bedrock, Anthropic, or OpenAI).

## Number of articles

The number of opened articles to use is chosen under "Recommended feeds" on the "General" tab of "Settings" (`/settings`).

| Item | Specification |
|---|---|
| Choices | 20, 50, 100, or 200 articles (`RECOMMEND_ARTICLES_CHOICES` in `settings.js`) |
| Initial value | 50 (`DEFAULT_RECOMMEND_ARTICLES`). An install from before this setting existed also gets 50, the fixed number it used until then |
| Stored in | `recommend_articles` in the `settings` table |
| When changed | Saved as soon as it is chosen, and used from the next search. The saved result is not searched again |
| Cost | A larger number sends more titles, so each search uses more input tokens |
| API | `recommend_articles` and `recommend_articles_choices` of `GET /api/settings`, and `recommend_articles` of `PUT /api/settings` (a value that is not a choice gets a 400) |

## Checking the suggestions

An LLM can name a site that does not exist or has no feed, so every suggestion is checked before it is shown.

| Item | Rule |
|---|---|
| Number of suggestions | Up to 8 (`MAX_CANDIDATES`). The LLM answers with a JSON array of the name, the URL, and the description (`reason`). It is told to describe the feed only, without mentioning the reader or the articles the reader opened |
| URL | Only `http` and `https`, up to 200 characters (`SUGGESTED_URL_MAX_CHARS`). Anything else is dropped without being fetched. The length is limited because a title that the LLM obeys could make it put the list of opened articles in a URL |
| Check | The URL is fetched in the same way as when a feed is added (`discoverFeed`; a site URL is resolved to its feed), through `safeFetch` ([operations.md](operations.md)). 4 at a time |
| Dropped | A URL at which no feed is found, a feed that is already subscribed, and a second suggestion of the same feed |
| Name shown | The title in the feed. If it has none, the name the LLM gave |
| Icon | Looked up on the page of the site for each feed that passed the check, in the same way as for a registered feed ("Thumbnails and icons" in [feeds.md](feeds.md)), and saved with the result. When it cannot be loaded, the initial letter is shown |
| When none remains | The search succeeds with an empty list, and the screen says that none of the suggested feeds could be confirmed |

## LLM call

The call goes through `complete()` in `llm-client.js`, the same as summaries ("LLM calls" in [summary.md](summary.md)). Output is at most 4,000 tokens. The model is read once at the start of a search.

| Situation | Result |
|---|---|
| No LLM model is chosen | 400. The LLM is not called and nothing is recorded |
| Fewer than 5 opened articles | 400. The LLM is not called and nothing is recorded |
| The answer is not a JSON array | 502 "Could not find recommendations (the answer of the model could not be read)" |
| The model refuses | 502 "Could not find recommendations (the model declined to answer)" |
| On Bedrock, no permission (403) | 502 "Could not find recommendations (no permission to use Amazon Bedrock)" |
| Other LLM errors | 502 "Could not find recommendations (provider name status code)" |

## Usage records

Every search is recorded in `summary_calls` with the kind `recommend` (the requested model and the numbers of input and output tokens). Failures are recorded too. The totals are on the "AI features" tab of Analytics ([analytics.md](analytics.md)).

## API

| Method and path | Content |
|---|---|
| `GET /api/recommendations` | The saved result: the time of the search (`at`; null if never searched), the number of articles it was based on (`based_on`), the number of suggestions checked (`candidates`), the feeds (`feeds`; each has `url`, `title`, `site_url`, `icon_url`, `reason` for the description, `articles` for the sample articles (`title`, `url`, `image_url`, `published_at`), and `subscribed`), the number of opened articles that would be used now (`opened`), the minimum (`min_opened`), whether a search is in progress (`running`), the hidden feeds (`hidden`; each has `url`, `title`, `site_url`, `icon_url`), and whether every feed found is hidden (`all_hidden`). `feeds` does not include the hidden ones |
| `POST /api/recommendations` | Searches, saves the result, and returns the same content as `GET` |
| `POST /api/recommendations/hidden` | Hides the feed whose URL is `url`, and returns the same content as `GET`. A feed that is not in the saved result gets a 404 |
| `DELETE /api/recommendations/hidden?url=…` | Takes the feed out of the hidden feeds, and returns the same content as `GET`. Nothing changes when it is not there |
