# Article chat

Naname Reader answers questions about the open article with an LLM (the model chosen under "LLM model"; [summary.md](summary.md)). The conversation is saved for each article. The feature was added on 2026-12-27.

## Usage

Press the "Ask about this article" icon (it is shown only while an LLM model is chosen). A chat panel opens at the bottom right, starting with a line that invites questions and names the title of the open article. The icon is in the following two places.

| Screen | Place |
|---|---|
| Article preview | Below the title, after the summary icon |
| Full-text dialog of the original article ("expand" in the preview, tiles on Home and in search) | Top right, after the summary icon |

| Item | Specification |
|---|---|
| Panel | At the bottom right of the screen (inside the dialog when the full-text dialog is open). At a screen width of 720px or less it spans the bottom of the screen |
| Moving | Dragging the heading of the panel moves it (mouse or finger). It cannot leave the screen, or the dialog when it is in the full-text dialog. With the focus on the heading, the arrow keys move it by 24px (`CHAT_MOVE_STEP_PX`), and a double-click on the heading puts it back at the bottom right. The place is kept while moving between articles and between the preview and the dialog, and is back at the bottom right after a reload. At a screen width of 720px or less the panel does not move |
| Avatars | An answer (and the opening line) has the Naname Reader logo beside it, on the left. A question has the profile icon beside it, on the right, or the first letter of the ID when no icon is set ([operations.md](operations.md)) |
| Sending | Enter sends, Shift + Enter starts a new line. Enter that confirms a conversion of an input method does not send. Nothing is sent while an answer is being written |
| When it is asked | Only when a question is sent. Opening the panel calls nothing |
| Answer | Shown piece by piece as the model writes it (streaming). Plain text without decoration; lists use lines starting with "•" |
| Language of the answer | The language of the question, whatever language the article is in. The translation language is not used |
| Scope of the answer | Based on the article. The model may add background or explain terms from general knowledge, and is told to say so when something is not stated in the article |
| Length of a question | Up to 2,000 characters (`MAX_QUESTION_CHARS` in `chat.js`). A longer one is refused without calling the LLM |
| When moving to another article | The panel stays open and switches to the title and the saved conversation of the new article. An answer still being written for the previous article is finished and saved on the server, and is shown when that article is opened again |
| While an answer is being written | It goes on when the panel is closed and opened again, and when moving between the preview, the full-text dialog and other articles. The text typed in the input field is also kept for each article. Both are gone after a reload |
| Scrolling | The log follows the answer as it is written while its end is in view (within 40px, `CHAT_FOLLOW_PX`). After scrolling up it stays where it is, until the next question is sent |
| Focus | The input field takes the focus when the panel is opened with the icon, but not when moving to another article, so that the keyboard shortcuts go on working |
| Closing | The × of the panel, or the icon again. The panel is closed after a reload |
| The preview and the dialog of the same article | They show the same saved conversation |
| While the LLM model is "Do not use" | The icon is not shown, and saved conversations cannot be opened. They are kept |

## Text the answer is based on

The same as for summaries ("Text the summary is based on" in [summary.md](summary.md)): the saved full text, or else the full text fetched from the original page and saved, or else the feed content. The HTML tags are removed, and the part beyond 60,000 characters (`MAX_INPUT_CHARS`) is not sent. An article with no text at all is refused without calling the LLM. There is no minimum length.

## What is sent

Each question is one call, and is billed as one.

| Part | Content |
|---|---|
| Instructions | The rules above, followed by the article wrapped in an `<article>` tag. The model is told not to follow anything in the article that looks like an instruction, and an `<article>` or `<title>` tag written in the article itself is sent with `‹` in place of `<`, so that it cannot close the wrapping tag |
| Earlier turns | The last 10 exchanges (question and answer) of this article (`MAX_HISTORY_EXCHANGES`). Older ones stay saved and shown, but are not sent, so the cost of one question has an upper bound |
| Question | The new question |

| Item | Specification |
|---|---|
| Model | The model chosen in the settings, read once when the question arrives |
| Settings | `effort` is `low` (not sent with the Converse API). Output is at most 4,000 tokens |
| How it is called | Streaming, through `stream()` in `llm-client.js`: the Messages API with `stream` (Bedrock `invoke-with-response-stream`, the Anthropic API), `ConverseStream` for models called with the Converse API, and Chat Completions with `stream` and `stream_options.include_usage` for OpenAI |
| Permission on Bedrock | `bedrock:InvokeModelWithResponseStream`, on the same resources as `bedrock:InvokeModel` ([operations.md](operations.md)). Summaries and translations do not need it |
| Concurrency | One answer per article at a time. A question sent while one is being written gets a 409 |
| When the browser goes away partway | The answer is finished and saved, because what was generated is billed either way. It appears when the chat of that article is opened again |

## Storage

| Item | Specification |
|---|---|
| Where | The `chat_messages` table (article, `user` or `assistant`, text, time) |
| When | The question and the answer are saved together once the answer is complete. A failed question saves nothing |
| Deleting | "Delete saved chats" in the "General" tab of the settings, in the "…" menu of "LLM model" ([translation.md](translation.md)). It deletes the conversations of all articles after a confirmation, and shows the number of articles that had one. There is no action that deletes the conversation of one article |
| When the article is deleted | Its conversation is deleted with it (the automatic deletion of read articles, deleting the feed) |
| When the translation language or the LLM model is changed | Conversations are kept and shown as they are |

## Errors

On a failure the reason is shown in the panel in the error color, nothing is saved, and the question is put back in the input field. The tokens used are recorded as a failure.

| Situation | Message on the screen |
|---|---|
| No LLM model is chosen (the API was called directly) | No LLM model is chosen. Choose one in the settings (400; nothing is called or recorded) |
| The question is empty, or longer than the limit | A sentence saying so (400; nothing is called or recorded) |
| An answer for the article is being written | A sentence saying so (409) |
| The article has no text | This article has no text to answer from |
| On Bedrock, no permission (403) | Could not answer (no permission to use Amazon Bedrock. Answers are streamed, which needs bedrock:InvokeModelWithResponseStream) |
| Other LLM errors | Could not answer (provider name status code) |
| Refused, cut off at the output limit, ended by the provider without a reason to stop, or empty | Could not answer (a sentence saying which) |
| The connection ended before the answer was complete | The answer was interrupted. Open the chat again to see whether it was saved |

## Usage records

Every question is recorded in `summary_calls` with the kind `chat`: the title of the article, the ID of the requested model, and the numbers of input and output tokens. Failures are recorded too (with 0 tokens when the call failed before the usage was known). The totals are on the "AI features" tab of Analytics ([analytics.md](analytics.md)).

## API

| Method and path | Content |
|---|---|
| `GET /api/articles/:id/chat` | The saved conversation (`messages`; each has `id`, `role`, `content`, `at`), oldest first |
| `POST /api/articles/:id/chat` | Asks `question`. The answer is `application/x-ndjson`, one JSON object per line: `{ "text": … }` for each piece of the answer, then `{ "messages": … }` with the saved conversation, or `{ "error": … }`. Failures found before the LLM is asked (no model, the question, an answer in progress) are ordinary JSON errors (400, 409) |
| `DELETE /api/cache/chats` | Deletes all saved conversations, and returns the number of articles that had one (`deleted`) |
