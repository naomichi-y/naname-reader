# Article summaries

Naname Reader summarizes an article with an LLM (a model on Amazon Bedrock, Claude on the Anthropic API, or a model on the OpenAI API) in the translation language ([translation.md](translation.md); Japanese at first).

## Usage

Press the "Summary" icon (it is shown only while an LLM model is chosen; "LLM model" below). A summary box opens below the title, and pressing the icon again closes it. The icon is in the following two places.

| Screen | Place |
|---|---|
| Article preview | Below the title |
| Full-text dialog of the original article ("expand" in the preview, tiles on Home and in search) | Top right |

The preview and the dialog of the same article use the same summary.

| Item | Specification |
|---|---|
| When it is created | Only when the icon is pressed. Opening an article does not create one (because each press is billed) |
| Target | All articles. An article in any language is summarized in the translation language |
| Storage | A summary, once created, is saved on the article, and from then on it is shown as is without calling Bedrock. There is no action to recreate the summary of one article; all saved summaries can be deleted at once with "Delete saved summaries" in the settings ("Deleting saved translations and summaries" in [translation.md](translation.md)). After the translation language is changed, the summary in the previous language is not used, and a new one is created in the new language |
| When moving to another article | The summary box closes. Even for an article with a saved summary, it is not shown until the icon is pressed |
| Shape of the summary | An overall summary of 1 to 2 sentences, and a bulleted list of 3 to 5 key points (each line starts with "•"). It is shown as plain text without decoration |
| Prompt | Written in English (`summarize.js`). It names the output language in English (for example "Japanese"), so the summary itself is written in the translation language |

## Text the summary is based on

| Order | Content |
|---|---|
| 1 | If a saved full text exists, use it |
| 2 | If not, fetch the full text from the original page, save it, and use it (because the feed content is often only an excerpt) |
| 3 | If the full text cannot be fetched, use the feed content |

- The text is sent with the HTML tags removed.
- An article whose text is shorter than 200 characters (`MIN_INPUT_CHARS`) is rejected without calling Bedrock.
- The part beyond 60,000 characters (`MAX_INPUT_CHARS`) is not sent (because billing is by the number of input tokens).
- The full text fetched for a summary is saved, but it does not change what the preview shows or what is translated.

## LLM model

The model used for summaries is chosen under "LLM model" on the "General" tab of "Settings" (`/settings`). The same model is also used for chat about an article ([chat.md](chat.md)), for questions to all articles ([ask.md](ask.md)), for translation when the translation engine is LLM ([translation.md](translation.md)), for recommended feeds ([recommendations.md](recommendations.md)), and for the AI picks on Home ([home-search.md](home-search.md)). It used to be called "Summary model" (the value that was chosen is carried over).

| Item | Specification |
|---|---|
| Selectable models | The table below (`LLM_MODELS` in `settings.js`; the lists fetched from Bedrock, from Anthropic, and from OpenAI, combined). On the screen, choosing a provider in the "Provider" field ("Do not use" first, then the providers in name order) lists its models in the "Model" field. A provider without its API key is shown as "Anthropic (API key required)" or "OpenAI (API key required)" and cannot be chosen |
| Vendor | Amazon Bedrock models are grouped by vendor inside the model field (Anthropic, Amazon, OpenAI, and so on). The vendor is read from the second part of the ID (`global.openai.…` → OpenAI; `VENDOR_NAMES` in `settings.js`) |
| Initial value of the provider field | The provider of the currently selected model, or "Do not use" when none is chosen. Switching the provider alone does not save; saving happens when a model is chosen. Choosing "Do not use" saves at once |
| Initial value | "Do not use" (`none`). Nothing is called, and nothing is billed, until a model is chosen. An install that already had feeds when this became the initial value keeps Claude Sonnet 5.6 on Amazon Bedrock, the former initial value (it is written to the settings once at startup; `db.js`) |
| While it is "Do not use" | The "Summary" icon is not shown, saved summaries cannot be opened, and "Test" is not shown. The chat icon ([chat.md](chat.md)), the tabs of Home ([home-search.md](home-search.md)), and "Ask your articles" ([ask.md](ask.md)) and "Recommended feeds" ([recommendations.md](recommendations.md)) in the sidebar are not shown either. The model field is hidden. The translation engine cannot be LLM ([translation.md](translation.md)) |
| Models of a provider without an API key | Shown with "no API key set" added to the provider name, but cannot be chosen |
| Stored in | The `settings` table on the server. One for the whole app, not per browser |
| When changed | The new model is used from the next summary and translation created. Summaries and translations created until then are used as they are and are not recreated |
| When the saved model can no longer be chosen | It is treated as "Do not use" (it disappeared from the list, the API key was removed, and so on). Below the field, a message in the error color says that the model (its ID) can no longer be used and asks to choose another. The saved value is kept, and is used again when the model can be chosen again |
| When it is changed to "Do not use" | If the translation engine is LLM, the engine is saved as "Do not use" too. Choosing a model later does not turn LLM translation back on; the engine has to be chosen again |

| Provider | Models | Condition for being selectable | Rates for the estimated cost |
|---|---|---|---|
| Amazon Bedrock (`bedrock`) | The list of inference profiles fetched from AWS ("Bedrock model list" below) | Always (called with the EC2 instance role, or with the access key when one is set). However, only models for which `bedrock:InvokeModel` is allowed work | For Claude, the values in the Anthropic rate table are the default, replaced by the values from the AWS price list when they can be fetched. Models other than Claude have no rates, and no estimated cost is shown |
| Anthropic (`anthropic`) | The list fetched from the Anthropic Models API ("Anthropic model list" below) | When an API key is set in the environment variable `ANTHROPIC_API_KEY` | The rate table in `settings.js` (`ANTHROPIC_PRICES`) |
| OpenAI (`openai`) | The list fetched from the OpenAI Models API ("OpenAI model list" below) | When an API key is set in the environment variable `OPENAI_API_KEY` | None. No estimated cost is shown ("—") |

### Bedrock model list

The list of Bedrock models is fetched from the list of inference profiles (`ListInferenceProfiles`) (`refreshBedrockModels` in `llm-client.js`).

| Item | Rule |
|---|---|
| When it is fetched | While a Bedrock model is the saved LLM model: at startup, every 24 hours after that, and when a Bedrock model is chosen for the first time (the save waits for the list). Also when "Amazon Bedrock" is picked in the "Provider" field of the settings (`POST /api/settings/models`), so that the models can be listed before one is chosen. An install that does not use Bedrock never calls AWS. After fetching, the rates of those models are looked up in the price list |
| Required permission | `bedrock:ListInferenceProfiles` on the instance role (on the IAM user, when an access key is used) |
| Models shown | Among the inference profiles provided by AWS, those whose status is `ACTIVE` and whose model generates text. Models other than Claude (Amazon Nova, OpenAI, and so on) are shown too |
| Models excluded | Those that do not generate text (embedding, reranking, video understanding, and so on). The list API does not return the type, so they are excluded by ID (`NOT_TEXT_GENERATION`: `embed`, `rerank`, `twelvelabs.`, `stability.`) |
| Profiles of the same model | For a model with several profiles of different scopes (`global.`, `jp.`, `apac.`), only the first one in this order is shown (`PROFILE_SCOPES`), because listing them all would repeat the same name |
| How it is called | Claude 4.7 and later use the Messages API shape (`messages`); earlier Claude models and models other than Claude use the Converse API (`converse`). This is decided from the ID (`bedrockApi` in `settings.js`; "LLM calls" below) |
| Name | For Claude, built from the ID (`global.anthropic.claude-sonnet-5-6` → Claude Sonnet 5.6). The price list is also searched by this name. For the others, the name given by AWS with the leading scope (Global, JP, and so on) removed |
| Order | In the saved list, Claude first (newest version first; within the same version, in the order Fable, Mythos, Opus, Sonnet, Haiku), and after that the other models by name. On the settings screen, the vendors are in name order, and the models of each vendor are in name order |
| Storage | The fetched list is kept in the `settings` table (`bedrock_models`) and is used after a restart too |
| When it cannot be fetched | The previously fetched list stays. If it has never been fetched, only one fixed model (Claude Sonnet 5.6) is shown. The settings screen shows the message described in "When the list cannot be fetched" below |

- Appearing in the list and being callable are separate things. If you choose a model that is not covered by `bedrock:InvokeModel`, summaries and translations fail with a permission error (403). For a model you use, add both the inference profile and the model behind it to the allowed resources ([operations.md](operations.md)).
- Bedrock does not return whether a model supports the `effort` parameter. The rule of calling only Claude 4.7 and later with the Messages API shape stands in for that (earlier Claude models do not accept the API version that the current SDK sends in that shape).
- With models other than Claude, the quality of summaries and translations varies by model. In particular, whether HTML tags are preserved in a translation breaks down more easily with smaller models. The prompt sent is the same as for Claude.
- Models other than Claude have no rates, so no estimated cost is shown ([analytics.md](analytics.md)).

### When the list cannot be fetched

The failure of the latest attempt to fetch the list is remembered (it is not saved; the list is fetched again at every startup) and shown under "LLM model" in the settings.

The message is shown while that provider is the one picked in the "Provider" field.

| Failure | `models_error` | Provider heading | Message below the select field (in the error color) |
|---|---|---|---|
| No permission (status code 401 or 403, `AccessDeniedException`) | `denied` | "Amazon Bedrock (no permission to fetch the list)" | For Bedrock, tells you to allow `bedrock:ListInferenceProfiles`. For Anthropic and OpenAI, tells you to check the API key |
| Other (network failure, not a single usable model) | `failed` | "… (could not fetch the list)" | Tells you that the list could not be fetched |

In both cases, a model can be chosen from the previously fetched list (or the one fixed model if there is none). This is because summaries and translations work as long as there is permission to call the model, even without permission to fetch the list.

### Anthropic model list

The list of Anthropic models is not fixed in the code; it is fetched from the Anthropic Models API (`GET /v1/models`) (`refreshAnthropicModels` in `llm-client.js`).

| Item | Rule |
|---|---|
| When it is fetched | At startup, and every 24 hours after that. If no API key is set, it is not fetched |
| Order | In the saved list, the order returned by the API (newer models first). On the settings screen, name order. The name is the API's `display_name` |
| Models not shown | Models that do not support the `effort` parameter (summaries and translations are requested with `effort`, so they would get a 400). Models for which support is unknown are shown |
| Storage | The fetched list is kept in the `settings` table (`anthropic_models`) and is used after a restart too |
| When it cannot be fetched | The previously fetched list stays. If it has never been fetched, a fixed list (Claude Sonnet 5.6, Opus 5.6, Haiku 5.5; `FALLBACK_MODELS`) |
| When the chosen model disappears from the list | It is treated as "Do not use" |
| Rates | The API does not return rates, so they come from the `ANTHROPIC_PRICES` table. A model not in the table uses the rates of the same family (`claude-opus-` and so on); if the family is unknown too, the rates of the first model in the list stand in |

- A new model becomes selectable the next time the list is fetched again (one day later at the latest, or after a restart). While it is not in the rate table, the estimated cost may differ from the actual cost. Fix the table then, and when prices change.

- Anthropic models send the article content outside AWS (to the Anthropic API).

### OpenAI model list

The list of OpenAI models is fetched from the OpenAI Models API (`GET /v1/models`) (`refreshOpenAiModels` in `llm-client.js`). OpenAI was added as a provider on 2026-12-26.

| Item | Rule |
|---|---|
| When it is fetched | At startup, and every 24 hours after that. If no API key is set, it is not fetched |
| Models shown | The API does not return the kind of a model, so text generation models are picked by ID: those starting with `gpt-`, `chatgpt-`, or `o` and a digit, except audio, realtime, speech, image, embedding, moderation, search, instruct, codex, computer use, and deep research models, and except dated snapshots (IDs ending in `-YYYY-MM-DD`) |
| Order | In the saved list, newest first (`created`). On the settings screen, name order. The name is the model ID, because the API returns no display name |
| Storage | The fetched list is kept in the `settings` table (`openai_models`) and is used after a restart too |
| When it cannot be fetched | The previously fetched list stays. If it has never been fetched, a fixed list (`gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-6-luna`; `FALLBACK_MODELS`) |
| When the chosen model disappears from the list | It is treated as "Do not use" |
| Rates | None. OpenAI has no API that returns prices, and no price table is kept, so the usage is recorded in tokens and the estimated cost is "—", left out of the totals |

- OpenAI models send the article content outside AWS (to the OpenAI API).
- Both lists are fetched from an API, so there is no work to add a model (only the rate table is fixed, if needed).
- Rates for the estimated cost are held per model (for Claude on Bedrock, the values from the AWS price list when they can be fetched; Anthropic models are not in the price list, so the values in the rate table in `settings.js`; no rates for models other than Claude on Bedrock, nor for OpenAI models). The estimated cost of a summary is calculated with the rates of the model used when it was summarized ([analytics.md](analytics.md)).

### Test

Pressing "Test" next to the "LLM model" field actually calls the currently selected model once and checks that it can be used (`testLlm` in `connection-test.js`).

| Item | Rule |
|---|---|
| What is sent | A short instruction that makes the model answer only "OK". Output is at most 1,000 tokens, and the wait is up to 30 seconds |
| On success | Below the field, shows the provider and model names, the seconds taken, and the beginning of the answer (up to 120 characters) |
| On failure | Below the field, shows the reason in the error color. The reason is the provider name and status code, followed by the returned error text (up to 200 characters). For a permission error, the missing resource appears here |
| Cost and records | It is a real call, so it costs a few dozen tokens. It is not a summary, so it is not recorded in the usage |
| When the result is cleared | When a setting (language, model, engine) is changed |

## LLM calls

The client is in `llm-client.js`, and summaries and LLM translation call only `complete()`. Chat calls `stream()`, which picks the destination in the same way and hands over the answer piece by piece ([chat.md](chat.md)). `complete()` picks the destination according to the provider of the chosen model and how it is called. The instructions and the article sent are the same for every way of calling.

| Item | Specification |
|---|---|
| Model | The model chosen in the settings screen ("LLM model" above) |
| Destination (Anthropic) | The Anthropic API (the Messages API at `api.anthropic.com`). Authentication is the API key in `ANTHROPIC_API_KEY` |
| Destination (OpenAI) | The OpenAI API (Chat Completions at `api.openai.com`). Authentication is the API key in `OPENAI_API_KEY`. The instruction is sent as a `developer` message, the length limit as `max_completion_tokens`, and `reasoning_effort` is `low`. A model that refuses `reasoning_effort` (400) is asked once more without it. The usage record keeps the ID chosen in the settings, not the dated snapshot named in the response |
| Destination (models other than Claude on Bedrock, and Claude before 4.7) | The Bedrock Converse API (Converse on `bedrock-runtime`). It can be called in the same shape regardless of the model. The permission is the same `bedrock:InvokeModel`. `effort` is not sent. For a model that does not accept the requested output length, the call is retried without specifying the length (the model's default length applies) |
| Destination (Claude 4.7 and later on Bedrock) | Bedrock `bedrock-runtime` (InvokeModel). Called with the ID of the inference profile. The region is `BEDROCK_REGION`, or `AWS_REGION` if it is not set. In Tokyo, the Messages API side (`bedrock-mantle`) does not have Sonnet 5.6, so this one is used |
| Authentication (Bedrock) | The EC2 instance role. No key needs to be set. Where there is no instance role, the access key of an IAM user (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`. "Calling Amazon Bedrock from outside EC2" in [operations.md](operations.md)) |
| Settings | `effort` is `low` (a summary does not need deep thinking, so speed and cost come first; it is not sent with the Converse API). Output is at most 4,000 tokens |
| Wait | Up to 120 seconds. A network failure is retried only once |
| Handling of the article | The article is wrapped in an `<article>` tag and passed as material, and the model is told not to follow anything in it that looks like an instruction. An `<article>` or `<title>` tag written in the article itself is changed as for the chat ([chat.md](chat.md)) |
| Concurrency | So that summaries of the same article do not run at the same time, a request waits for the one in progress. One in another language is not waited for |

### When the summary is cut off

When the answer stops at the output limit (`stop` is `max_tokens`: `max_tokens` on Claude and Converse, `length` on OpenAI), the summary is not saved and an error is shown on the screen, the same as for LLM translation. A saved summary is reused from then on, so a cut-off one would otherwise stay for good. The tokens used are recorded in the history as a failure. Pressing the icon again asks the model again, which is billed again. Before 2026-12-27 a cut-off summary was saved as it was.

### When the model refuses

When the model refuses to summarize (`stop_reason` is `refusal`), the summary is not saved and an error is shown on the screen. There is no retry with another model. It is recorded in the history as a failure.

### Errors

| Situation | Message on the screen |
|---|---|
| No LLM model is chosen (the API was called directly) | No LLM model is chosen. Choose one in the settings (400. The full text is not fetched, the LLM is not called, and nothing is recorded) |
| The text is short | The text is too short to summarize |
| On Bedrock, the instance role (or the IAM user of the access key) has no permission (403) | Could not summarize (no permission to use Amazon Bedrock) |
| Other LLM errors | Could not summarize (provider name status code). Example: `Anthropic 401` is when the API key is wrong |
| Refused | Could not summarize (the model declined to summarize this article) |
| Cut off at the output limit | Could not summarize (the summary got cut off partway) |

## Usage records

Every time a summary is requested, the target article, the ID of the requested model, and the numbers of input and output tokens are recorded in `summary_calls` (the model name in the response can have a different form, which would make it impossible to look up the rates by ID, so the requested ID is kept). Failures are recorded too. A summary is recorded with the kind `summary`; the same table also holds the searches for recommended feeds, with the kind `recommend` ([recommendations.md](recommendations.md)). The AI picks on Home have the kind `recommend_articles` ([home-search.md](home-search.md)). Questions in the article chat have the kind `chat` ([chat.md](chat.md)), and questions to all articles the kinds `ask` and `ask_search` ([ask.md](ask.md)).
The totals can be seen on the "AI features" tab of Analytics ([analytics.md](analytics.md)).

## API

| Method and path | Content |
|---|---|
| `POST /api/articles/:id/summarize` | Creates and saves a summary, and returns the article. If one is already saved, returns it as is. When no LLM model is chosen and none is saved, 400 |
| `DELETE /api/cache/summaries` | Deletes all saved summaries, and returns the number of articles that had one (`deleted`) ([translation.md](translation.md)) |
| `GET /api/summary/usage` | Usage of the AI features ([analytics.md](analytics.md)) |
| `GET /api/settings` | The LLM model (`llm_model`; `none` when none is chosen), the saved model that can no longer be used (`llm_model_unavailable`; null if there is none), the list of models (`llm_models`; each model has `provider` for its provider and `available` for whether it can be chosen), and the list of providers (`llm_providers`; each provider has `models_fetched_at` for the time its model list was last fetched (null if not yet) and `models_error` for the failure of the latest attempt to fetch it). Returned together with the translation language |
| `PUT /api/settings` | Changes the LLM model (`llm_model`; `none` for "Do not use"). A model not in the list, and a model of a provider without an API key, get a 400 |
| `POST /api/settings/models` | Fetches the model list of the provider in `provider` again and returns the settings. Only `bedrock` is accepted; anything else gets a 400 |
| `POST /api/settings/test` | "Test" in the settings. If `target` is `llm`, actually calls the LLM model once; if `translate`, the translation engine ([translation.md](translation.md)). The result is `{ ok, name, sample, ms }`, and a failure is `{ ok: false, name, message, ms }`; both are 200. Any other `target` gets a 400 |

The article from `GET /api/articles/:id` includes the saved summary (`summary`; null if there is none).
