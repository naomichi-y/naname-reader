# Translation

Naname Reader translates an article into the translation language with the translation engine chosen in the settings. The translation engine detects the source language automatically. The result is saved, and from then on the saved translation is used.

## Translation language

This is the language in which translations and summaries are created. The language of the interface text is decided by a separate setting, "Display language" ([display-language.md](display-language.md)). It is chosen on the "General" tab of "Settings" (`/settings`).

| Item | Specification |
|---|---|
| Initial value | The same as the display language, until a language is chosen here (English on a new install). While none is chosen, changing the display language changes the translation language with it, and translations and summaries made in the other language are no longer used. Once chosen, it no longer follows. If the display language is not one of the selectable languages, English |
| An install that never chose a language | Until 2026-12-27 the initial value was Japanese. From then on such an install follows the display language too: with the display in English, translations and summaries are made in English, and the Japanese ones are kept but not used until Japanese is chosen |
| Selectable languages | Japanese, English (`LANGUAGES` in `settings.js`) |
| A saved setting in a language that can no longer be chosen | Treated as not chosen (the initial value). Translations and summaries created in that language are kept, but are not used |
| Stored in | The `settings` table on the server. One for the whole app, not per browser |
| When changed | The screen is reloaded. Translations and summaries created until then are kept, not deleted, but are not used. They are recreated in the new language when an article is opened (this costs money) |
| When changed back | Unless they have been overwritten, the translations and summaries created before are used again |

Each translation and summary records the language it was created in (`translation_lang`, `summary_lang`). Old ones without a record are treated as Japanese.

## Translation engine

This is the service used for translation. It is chosen on the "General" tab of "Settings" (`/settings`).

| Engine | Setting value | Destination | Condition for being selectable | Billing unit |
|---|---|---|---|---|
| LLM | `llm` | The model chosen under "LLM model" (besides Claude, other models on Amazon Bedrock can be chosen too). The model and the destination (Amazon Bedrock, the Anthropic API, or the OpenAI API) are decided by "LLM model" ([summary.md](summary.md)) and are shared with summaries | While an LLM model is chosen | Number of input and output tokens |
| Google Cloud Translation | `google` | Cloud Translation Basic (v2) | When an API key is set in the environment variable `GOOGLE_TRANSLATE_API_KEY` | Number of characters |
| DeepL | `deepl` | DeepL API | When an API key is set in the environment variable `DEEPL_API_KEY` | Number of characters |

| Item | Specification |
|---|---|
| Initial value | "Do not use" (`none`). Nothing is called, and nothing is billed, until an engine is chosen. An install that already had feeds when this became the initial value keeps LLM, the former initial value (it is written to the settings once at startup; `db.js`) |
| While it is "Do not use" | The "Show translation" icon is not shown, saved translations cannot be opened, and "Test" is not shown |
| LLM while no LLM model is chosen | Shown in the list with "no LLM model chosen" added, but cannot be chosen. If the LLM model is changed to "Do not use" while the engine is LLM, the engine is saved as "Do not use" too, and choosing a model later does not bring it back |
| Stored in | The `settings` table on the server. One for the whole app, not per browser |
| Order in the select box | "Do not use" first, then the engines in name order |
| Engines without an API key | Shown in the list with "no API key set" added, but cannot be chosen |
| When changed | The new engine is used from the next translation created. Translations created until then are used as they are and are not recreated (the title and the body may have been translated by different engines) |
| When the API key is removed after the engine was chosen | It is treated as "Do not use" |

- Google Cloud Translation and DeepL send the article content to services outside AWS.
- The Amazon Translate engine has been removed. A setting that had it selected is treated as "Do not use", and translations created until then are used as they are. The permissions `translate:TranslateText`, `translate:TranslateDocument`, and `comprehend:DetectDominantLanguage` on the instance role are no longer needed.
- With a key of the DeepL free plan (ending in `:fx`), the destination becomes `api-free.deepl.com`.
- The heading of the translation pane shows only the language name, as in "Japanese translation", and does not show the engine name (because a saved translation was not necessarily created by the current engine).
- To add an engine, add it to the list in `settings.js`, add `translate-<engine>.js` (two functions that translate the title and the body, and the size limit of one request), and add it to `ENGINES` in `translate.js`.

### Test

Pressing "Test" next to the "Translation engine" field actually translates a short sentence with the currently selected engine and checks that it can be used (`testTranslate` in `connection-test.js`).

| Item | Rule |
|---|---|
| Sentence translated | One English sentence. When the translation language is English, one French sentence |
| On success | Below the field, shows the engine name, the seconds taken, and the translation |
| On failure | Below the field, shows the reason in the error color (the same reason as in "Errors" below, followed by the returned error text) |
| Cost and records | It is a real translation, so it costs that much. Like other translations, it is recorded in the usage, and its type is "Settings test" (`source` is `test`) |

- The test of the LLM model is in "Test" in [summary.md](summary.md).

## Whether to translate

The check that guessed the language from the kinds of characters (the former `isForeign`) has been removed. With "Show translation" on, the title is translated first. If the source language detected by the translation engine at that point (`source_lang`) is the same as the translation language, the body is not translated and the translation pane is not shown either. If it differs, the body is translated too.

- The source language of an article becomes known the first time it is translated. Until then, the article is treated as one that "needs translation".
- The source language is detected from the title alone. For a Japanese article with an English title, for example, the body may be sent for translation too.
- Languages are compared ignoring differences of region and script (`en` and `en-US` are the same).
- Even for an article found to be in the same language, the cost of one title translation and detection is incurred.

## Two panes, top and bottom

The "Show translation" icon is shown only while a translation engine is chosen ("Translation engine" above). Choosing "Show translation" (on the screen it includes the language name, as in "Show Japanese translation") puts the original at the top and the translation at the bottom (the translation alone, when "Show translation only" below is chosen). With nothing chosen, only the original is shown, and merely opening an article does not split the view. It applies to the following two screens.

- Article preview
- Full-text dialog of an article

"Show translation" applies only to the article it was chosen for. Moving to another article returns to showing only the original.

The two panes keep their scroll positions in sync. The translation has the same sequence of paragraphs as the original, so "which paragraph, and how far into it, is being viewed" is mirrored to the other side. When the numbers of paragraphs do not match, the positions are matched by the ratio to the whole.

### "Show translation" and "Show original only"

Each of the two screens has a toggle icon, which is always shown. The icon is not colored in either state.

- At first only the original is shown. Pressing the icon shows the translation. Pressing it again returns to the original only.
- The translation pane has a close button (×) at its top right. It does the same as pressing the icon again: the view returns to the original only. The button stays at the top right while the pane is scrolled.
- "Show translation" is not carried over to the next article. When you move to something else, close it, or reload the screen, the view returns to the original only. Reopening the same article later also starts with the original only. It is not saved in the browser either (the former `showTranslation` in `localStorage` is not used and is deleted).
- The preview and the full-text dialog of the same article share the state. If you choose "Show translation" in the preview and then open the full-text dialog, the dialog opens with the translation too.
- Nothing is translated while only the original is shown. The translation is made at the moment you switch back to the Japanese translation.

### "Show translation only" and "Show original too"

The translation pane has a button for this at its top right, next to ×. It hides the original, so that the translation takes up the whole height.

| Item | Specification |
|---|---|
| Initial value | Both are shown |
| Storage | Shared by the preview and the full-text dialog and saved in the browser (`translationOnly` in `localStorage`). Unlike "Show translation", it applies to the next article too: choosing "Show translation" there shows the translation only |
| What moves to the translation pane | What is under the title of the original: the icons (in the preview), the feed name and the time, and the summary |
| Until the title is translated | The title of the original is shown in its place |
| Reading position | The paragraph being read stays in place when switching, and the original comes back at the same paragraph, also when the translation is closed. A translation that opens alone starts at the paragraph of the original that was being read; one that is still being made moves there once it is translated that far, unless it has been scrolled |
| When the original is shown anyway | An article already in the translation language, and one whose text could not be fetched. The button is not shown for the latter |

### Changing the split

Grabbing the bar at the boundary of the two panes and moving it up or down changes the split.

| Item | Specification |
|---|---|
| Initial split | Half and half |
| Movable range | The original pane is 20% to 80% of the whole (`SPLIT_MIN`, `SPLIT_MAX`). Neither pane disappears |
| Reset | Double-clicking the boundary returns it to half and half |
| Keyboard | With focus on the boundary, the up and down arrow keys move it by 5% (`SPLIT_STEP`) at a time |
| Touch | It can also be moved by grabbing it with a finger |
| Storage | Shared by the two screens and saved in the browser (`splitRatio` in `localStorage`). It opens with the same split after moving to another article and after a reload |

## When to translate

| Target | Timing |
|---|---|
| Article preview | 0.7 seconds after "Show translation" is chosen |
| Full-text dialog of an article | With "Show translation" on, after the full text has been fetched |

- Nothing is translated while the full text is being fetched. This avoids translating both the feed content and the full text and being billed twice.
- So that translations of the same article do not run at the same time, those in progress are merged into one on the server side. Even when the translation of the excerpt and the translation of the full text are requested at the same time, the title is translated only once.
- The translation language is read once when a translation starts. If the language is changed before the body comes back, that body is not saved, so one article never holds a title and a body in two languages. A request made in the new language does not wait for the one in the old language; it starts its own.
- The translation is shown from the top as it is made: first the title, then the paragraphs translated so far, with "Translating…" below them. Chunks that come back out of order wait for the ones before them. Each part is sanitized before it is sent to the screen. While it is incomplete, the two panes are matched by paragraph, and the original does not scroll past the last paragraph that is translated.
- Only a translation that is complete is saved. It is finished and saved even when the pane is closed or the browser goes away partway. Opening it again while it is being made shows what there is so far, without calling the engine again.
- On failure, an error is shown in the translation pane ("Errors" below).

## How it translates

| Target | Method |
|---|---|
| Title | Sent as is in one request |
| Article body (HTML) | Split at the boundaries of top-level elements into pieces no larger than the limit of each engine, and sent as HTML. `pre` (blocks of code) is not sent and is put back as is. Inline `code` gets `translate="no"` so that it is not translated |

- The source language is not specified; the translation engine detects it.
- When a single element alone exceeds the limit (for example, an article whose whole body is inside one `div`), the start and end tags of that element are left untranslated and it is split at the boundaries of the elements inside it. Paragraphs (`p`), list items, headings, tables, quotations, and figures are sent as one piece as long as they fit within the limit (because splitting inside them would break sentences).
- Tables, list items, quotations, and figures that exceed the limit are split at the boundaries of the elements inside them (rows, paragraphs, and so on). A part that still cannot be split and exceeds the limit (a very long paragraph, for example) is put back as the original without translation. This is because sending it would cut the response off partway and leave the whole article untranslated.
- An element that contains a `pre` of 1KB or more (`LITERAL_PRE_MIN_BYTES`) is split even if it fits within the limit, and the `pre` is not sent (so as not to be billed for sending something that is not translated). An element is not split for a small `pre`; the `pre` gets `translate="no"` and is sent together with the rest.
- For the LLM, chunks are filled up to 3KB (`chunkBytes`), because the time a chunk takes grows with its length. Only a paragraph or the like that is longer by itself is sent in one piece up to 8KB (`maxChunkBytes`), as is text written directly beside inline elements. For a long body the 3KB grows, up to 8KB, so that small chunks do not use up the limit on the number of requests below. If they still do (an article with many `pre`), the body is split again with chunks of 8KB before anything is left out.
- Chunks without text (only whitespace, a line break, or an image) are not sent.
- At most 100,000 characters of one body are sent, counted with the HTML tags (`MAX_BODY_CHARS` in `translate.js`). What is not sent, such as `pre`, does not count. At most 200 requests are made for one body (`MAX_BODY_REQUESTS`, without counting the retry after a network failure), because the text after a `pre` that is not sent starts a new request. A body longer than either limit is translated up to there, never stopping inside a paragraph, and the rest is left out of the translation pane. "This article is long, so only its first part was translated" is shown above the translation and again where it ends. Whether it was cut is saved with the translation (`translated_cut`, `translated_full_cut`). Translations saved before 2026-12-27 are complete.
- The translated HTML is sanitized once more before it is saved.

The engines differ as follows.

| Engine | Limit for splitting the body | Detection of the source language from the title | How the body is sent |
|---|---|---|---|
| LLM | About 3KB per chunk; 8KB for one paragraph | The model is made to answer with the language code and the translation in a fixed form (`<lang>`, `<translation>`). If the form differs, the whole response is used as the translation and the source language stays unknown | Each chunk is wrapped in a `<source>` tag and passed, and the model is told to keep the tags and translate only the text. Up to 8 are sent at the same time |
| Google Cloud Translation | 20KB | Uses the returned `detectedSourceLanguage` | Sent with `format` set to `html` |
| DeepL | 30KB | Uses the returned `detected_source_language` | Sent with `tag_handling` set to `html` |

### LLM

| Item | Specification |
|---|---|
| Destination | The same as for summaries ("LLM calls" in [summary.md](summary.md)). The client is shared in `llm-client.js` |
| Model | Read once when the translation of a title or a body starts. Changing the LLM model while a body is being translated does not change the model for its remaining chunks |
| Settings | `effort` is `low`. Output is at most 2,000 tokens for the title and at most 16,000 tokens for one chunk of the body |
| Wait | Up to 180 seconds per request (a translation outputs about as much as the original, so the wait is longer than for a summary). A network failure is retried only once |
| Handling of the article | The content of the tag is passed as the thing to translate, and the model is told not to follow anything in it that looks like an instruction. A `<title>`, `<translation>`, or `<lang>` tag written in a title is sent with `‹` in place of `<`, so that it cannot be taken for a tag of the prompt or of the answer. The `<` is put back in the translation; a `‹` that the title had itself, or one closed by `›` as a quotation mark, stays |
| Prompt | Written in English (`translate-llm.js`). It names the target language in English (for example "Japanese") |
| When the model refuses (`stop_reason` is `refusal`) | The response is not used as a translation, and it is an error. There is no retry with another model |
| When the response is cut off partway (`stop_reason` is `max_tokens`) | The response is not used as a translation, and it is an error |
| Wrapping that was not asked for | If the response has a Markdown code fence or a `<source>` tag around it, it is removed |

- A part that is already written in the translation language is output as is.
- It takes longer than a dedicated translation service. A long article makes as many requests as there are chunks.

### Google Cloud Translation and DeepL

- The API key is sent in a header, not in the URL (`x-goog-api-key` for Google, `Authorization: DeepL-Auth-Key` for DeepL).
- The translation language is converted to the notation of each service before it is sent. Google takes the code as is; for DeepL, Japanese is `JA` and English is `EN-US`.
- One request is limited to 30 seconds. There is no retry.

## Errors

When a translation fails, the translation pane shows "Could not translate (reason)". Paragraphs already shown stay above it, but they are not saved, and the next attempt starts over from the body. When the connection breaks partway, it shows "The translation was interrupted" instead; the server goes on, so showing the translation again gives the rest.

| Situation | Reason shown |
|---|---|
| The LLM refused, the translation was cut off partway, or the translation was empty | A sentence saying so |
| The body could not be split, or the translated HTML is too long ("Parsing what was fetched" in [operations.md](operations.md)) | "The page or feed is too large or too complex to read" alone. When the translation is too long, it has already been billed |
| No translation engine is chosen (the API was called directly) | "No translation engine is chosen. Choose one in the settings" alone, with 400. Nothing is called and nothing is recorded |
| Google Cloud Translation or DeepL returned an error | The service name and the status code (`DeepL 456` is when the character limit of the plan has been reached) |
| Other (an LLM error, a network timeout, and so on) | The engine name (for LLM, the name of the model's provider) and the status code (or the kind of error if there is none). Examples: `Amazon Bedrock 403`, `Anthropic 401` |

## Deleting saved translations and summaries

Saved translations, saved summaries, and saved chats are deleted with separate actions in the "General" tab of the settings, in the "…" menu of each section. They are for having them created again, for example after the LLM model or the translation engine is changed.

| Button | Where it is | What is deleted |
|---|---|---|
| "Delete saved translations" | In the "…" menu of "Translation engine" | On every article: the translation of the title, of the body, and of the full text, and the detected source language. Translations by an LLM are included |
| "Delete saved summaries" | In the "…" menu of "LLM model" | On every article: the summary |
| "Delete saved chats" | In the "…" menu of "LLM model", after "Delete saved summaries" | On every article: the saved chat ([chat.md](chat.md)). The confirmation does not mention billing, because nothing is created again |

| Item | Specification |
|---|---|
| Where the actions are | Each of the two sections has one "…" button after "Test" (its label is "Saved summaries and chats" or "Saved translations"). Pressing it opens a menu that lists the delete actions in the error color. The menu closes when an action is chosen, with Escape, or with a click outside it, and it is shifted so that it stays inside the screen. "Test" and "…" are filled buttons, so that they do not look like the select boxes |
| When the buttons are shown | Always, also while "Do not use" is chosen (translations and summaries saved earlier may remain) |
| What is kept | The articles themselves, the fetched full text, read state, bookmarks, the usage records (Analytics), and the settings. One button does not delete what the other deletes |
| Confirmation | A dialog asks before deleting, and says that the articles are kept and that a translation (or a summary) is created again when an article is translated (or summarized). It does not mention the cost. Cancelling deletes nothing |
| After deleting | The number of articles that had one is shown under the row. Nothing is recreated automatically: a translation or a summary is created again only when an article is translated or summarized, and that is billed again |
| Search | After the translations are deleted, an article is no longer found by the words of its translated title until it is translated again |
| While a translation or a summary is being created | One that finishes after the deletion is saved as usual |

## Usage records

Every time one translation is done, the type (article), the part (title / body), what was translated, the translation engine used, the number of characters sent, the number of requests, and the error are recorded. For LLM, the model and the numbers of input and output tokens are recorded too. Records from before the engine became selectable are kept as those of the removed Amazon Translate and are not deleted (the number of units billed for automatic language detection is also only in those records).
Even when a translation fails partway, what was sent until then is billed, so it stays in the records. With LLM, when one chunk of the body fails, the remaining chunks are not sent (because they would be billed although they cannot be used as a translation). For the chunks already sent, the responses are awaited and the token counts are recorded. For how the totals appear, see [analytics.md](analytics.md).

## API

| Method and path | Content |
|---|---|
| `DELETE /api/cache/translations` | Deletes all saved translations, and returns the number of articles that had one (`deleted`) |
| `DELETE /api/cache/chats` | Deletes all saved chats ([chat.md](chat.md)) |
| `GET /api/settings` | The translation language (`language`) and the list of selectable languages (`languages`). The translation engine (`translate_engine`; `none` when none is chosen) and the list of engines (`translate_engines`; each engine has `available` for whether it can be chosen and `key_env` for the name of the environment variable of its API key) |
| `PUT /api/settings` | Changes the translation language (`language`) and the translation engine (`translate_engine`; `none` for "Do not use"). A language that cannot be chosen, an engine without an API key, LLM while no LLM model is chosen, and an engine not in the list get a 400. When the LLM model is sent in the same request, LLM is judged against that model. When sent together with the display language ([display-language.md](display-language.md)) or the LLM model ([summary.md](summary.md)), nothing is changed if any of the values cannot be chosen |
| `POST /api/settings/test` | "Test" in the settings (`target` is `translate`). The shape is in "API" in [summary.md](summary.md) |

The API for translating articles is in [articles.md](articles.md).
