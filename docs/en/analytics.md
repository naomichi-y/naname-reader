# Analytics

This screen shows the usage of external services and the fetch status of feeds. The tabs are in the order "Feeds, Translation, AI features".

| Tab | URL |
|---|---|
| Feeds | `/analytics` |
| Translation | `/analytics/translate` |
| AI features | `/analytics/summary` |

The former `/analytics/feeds` also opens "Feeds". The maximum width of the content is 960px. A table that is wider than the screen (on a narrow screen) scrolls sideways by itself, and the rest of the page stays in place.

## Feeds

This is the fetch status of each feed.

| Part | Content |
|---|---|
| Numbers at the top | The number of feeds, the number of feeds failing to fetch, and the time of the last fetch |
| List | Feed name and category, status (OK / failed with the reason / not fetched yet), date and time of the last fetch, date and time of the latest article, number of articles added in the last 7 days, and total number of articles |

- Failing feeds come first, then the least recently fetched.
- "Status" is the result of the latest fetch attempt. The history of each fetch is not recorded.
- "Last 7 days" counts by the date and time an article was added, not by its publication date.

## Translation

This is the translation usage. The amounts are estimates calculated by the rule of the translation engine ([translation.md](translation.md)) used when the text was translated.

| Engine | Calculation | Rate |
|---|---|---|
| LLM | Number of input tokens × rate + number of output tokens × rate. The rates are those of the model used when the text was translated | Per model (the table in "LLM model" in [summary.md](summary.md)). For Claude on Bedrock they are fetched from the price list, and for Anthropic models they are fixed values. For models other than Claude on Bedrock, and for OpenAI models, the rates are unknown, so no estimated cost is shown ("—") and it is not included in the totals either |
| Google Cloud Translation | Number of characters sent × rate | Fixed at 20 dollars / 1 million characters (`googlePerMillionChars` in `pricing.js`) |
| DeepL | Number of characters sent × rate | Fixed at 25 dollars / 1 million characters (`deeplPerMillionChars`; the pay-as-you-go rate of API Pro, not including the monthly base fee) |
| Amazon Translate (removed engine; past records only) | Number of characters sent × rate, plus "number of units × rate" for the automatic detection of the source language (Amazon Comprehend) | Fixed at 15 dollars / 1 million characters and 0.0001 dollars / unit (`amazonPerMillionChars`, `amazonDetectPerUnit`; no longer fetched from the price list) |

| Part | Content |
|---|---|
| Numbers at the top | The number of characters, the estimated cost, and the number of translations in the selected month |
| Usage by month | Number of characters, estimated cost, number of translations, and number of requests |
| By type | For the selected month, the count, number of characters, and estimated cost of each type. The types are articles and "Settings test", for text translated with "Test" in the settings ([translation.md](translation.md)). Records from the time the X feature existed remain as "X posts" |
| By engine | For the selected month, the count, number of characters, and estimated cost of each translation engine. In descending order of the number of characters |
| Translation history | The latest 100. Date and time, type and part (title / body) and translation engine, item, number of characters, and estimated cost. A failed one gets a "Failed" mark, with the reason (the recorded error text) below it |

- Only the period since this app started recording is counted (months are divided in Japan time).
- Usage records older than the beginning of the month 13 months ago are deleted ("Cleaning up old data" in [operations.md](operations.md)). This is common to translation and summaries.
- Records from before the translation engine became selectable are calculated as Amazon Translate. They appear under the name "Amazon Translate" in the by-engine table and in the history.
- The number of characters is the number of characters sent, for every engine. For LLM, it does not include the instruction text and does include the tags that wrap the text to translate (it is not used for the estimated cost).
- The rates of Google Cloud Translation and DeepL cannot be fetched from the price list, so they are fixed values. When the prices change, fix `pricing.js`.
- Free tiers and monthly base fees are not taken into account. The number of characters of a body includes the HTML tags, so the amount may come out higher than the actual bill.

## AWS rates

The rates of Amazon Bedrock models are fetched from the AWS price list (Price List API) (`pricing.js`). They cannot be specified with environment variables.

| Item | Rule |
|---|---|
| When they are fetched | Only while a Bedrock model is the saved LLM model: at startup, every 24 hours after that, and when a Bedrock model is chosen for the first time (after the model list is fetched) |
| Target region | The rates of `BEDROCK_REGION` (or `AWS_REGION` if it is not set) |
| LLM model | Claude models on Bedrock that are in the list (those called with the Messages API shape) are looked up by `priceName` (the model name in the price list; the same as the display name). Models other than Claude are not looked up. For a `global.` model, the input and output rates of the row that does not depend on the region |
| When they cannot be fetched | The calculation uses the default rates (or the previously fetched values, if any). Only the items that were fetched are replaced |
| Required permission | `pricing:GetProducts` on the instance role (on the IAM user, when an access key is used) |

The rates of Anthropic API models are not in the price list, so they come from the rate table in `settings.js` ("Anthropic model list" in [summary.md](summary.md)). The rates of Google Cloud Translation and DeepL are not in the price list either, so they are held as fixed values in `pricing.js`. The rates of the removed Amazon Translate are also held as fixed values, for the past records.

The usage API returns the rates and the time they were last fetched (`prices_fetched_at`; null if not yet).

## AI features

This is the usage of summaries and of searches for recommended feeds ([recommendations.md](recommendations.md)), of AI picks on Home ([home-search.md](home-search.md)), of questions in the article chat ([chat.md](chat.md)), and of questions to all articles ([ask.md](ask.md)), by the LLM. The amounts are estimates of "number of input tokens × rate + number of output tokens × rate".

| Rate | Value |
|---|---|
| Input | Fetched from the price list (the default for Claude Sonnet 5.6 is 2 dollars / 1 million tokens) |
| Output | Fetched from the price list (likewise, 10 dollars / 1 million tokens) |

The estimated cost is calculated with the rates of the model used at the time. Usage on models with unknown rates (models other than Claude on Amazon Bedrock) is shown as "—" and is not included in the monthly total either. The description shows the rates of the model currently chosen under "LLM model" in the settings. Translation by the LLM is not included here; it appears on the "Translation" tab.

| Part | Content |
|---|---|
| Numbers at the top | The number of uses and the estimated cost this month, both for the summaries, the searches for recommended feeds, the AI picks, the chat, and the questions to all articles together. A question to all articles counts as one use, although it can make two calls; the history lists both |
| Usage by month | Number of summaries, number of searches for recommended feeds, number of AI picks, number of chat questions, number of questions to all articles, numbers of input and output tokens, and estimated cost. The tokens and the cost are the total of all of them |
| AI feature history | The latest 100, summaries, searches for recommended feeds, AI picks, chat questions, and questions to all articles together. Date and time, type (Summary / Recommended feeds / Recommended articles / Chat / Question to all articles / Search for a question), target article (the question for questions to all articles; empty except for these, summaries, and chat), numbers of input and output tokens, and estimated cost. A failed one gets a "Failed" mark, with the reason (the recorded error text) below it |

- Only the period since this app started recording is counted (months are divided in Japan time).
- The default rates are the prices of each model on the Anthropic API. Bedrock prices are set separately, so the values fetched from the price list are used.
- The estimated cost in the history is also calculated with the rates of the model of that call. Even if the model is changed along the way, usage on the previous model keeps the rates of the previous model.

## API

| Method and path | Content |
|---|---|
| `GET /api/feeds/status` | Fetch status of each feed, the automatic fetch interval (minutes), and whether a fetch is in progress |
| `GET /api/translate/usage` | Translation usage |
| `GET /api/summary/usage` | Usage of the AI features. Each month has `summaries`, `recommendations`, `article_recommendations`, `chats`, and `asks` (the numbers of each), and each record of the history has `kind` (`summary`, `recommend`, `recommend_articles`, `chat`, `ask`, or `ask_search`) |
