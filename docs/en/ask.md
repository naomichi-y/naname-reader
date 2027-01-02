# Questions to all articles

Naname Reader answers a question from all the saved articles, with links to the articles it used. The screen is "Ask your articles" in the sidebar (`/ask`), shown only while an LLM model is chosen ([summary.md](summary.md)). Questions about one open article are a separate feature ([chat.md](chat.md)).

## Usage

| Item | Specification |
|---|---|
| Conversation | There is one. It is saved until it is cleared, and shown again the next time the screen is opened |
| Long conversation | The last 20 exchanges (`PAGE_EXCHANGES`) are shown, so that the screen opens at the same speed however long it gets. "Show earlier messages" at the top adds the 20 before them |
| Sending, length of a question, language of the answer, scrolling | The same as in the article chat ([chat.md](chat.md)) |
| When the LLM is called | Only when a question is sent. Each question makes up to two calls ("How a question is answered" below) |
| While waiting | "Looking for articles…", then "Reading the articles found (N)…", then the answer piece by piece |
| Citations | Below each paragraph, or each item of a list, are the articles it comes from, one line each: a small thumbnail (48 × 32 pixels; none when the article has no image) and the title. A citation at the end of a statement is taken out of the text. Any other may be a word of its sentence ("According to …"), and so may one at the end that completes it ("Source: …"), so it stays as a small link, "[source]"; the model is told not to write such ones. For a deleted article it is marked "(deleted)" and cannot be pressed. An article used in several places of an answer is shown only at the first. A long title is cut; pointing at it shows all of it and the feed. Pressing a title opens the article in the full-text dialog, as a tile on Home does ([home-search.md](home-search.md)), and marks it as read |
| Headings | A line right before a list is shown in bold, when it has at most 60 characters (`MAX_HEADING_CHARS`), cites nothing, and does not end a sentence |
| A cited article that was deleted | Its title stays, without the thumbnail and with "(deleted)", and cannot be pressed |
| When another screen is opened | The answer goes on being written, and is there on coming back. After a reload, the screen asks every 3 seconds (`ASK_POLL_MS`) until the answer is saved |
| One at a time | A question sent while another is being answered (from another tab) gets a 409 |
| "Clear conversation" | At the top right, after a confirmation. Not possible while an answer is being written. "Delete saved chats" in the settings is for the chats of the articles and leaves this conversation |
| No LLM model chosen | The screen opened by its URL asks to choose one. The saved conversation is kept |

## How a question is answered

1. The LLM turns the question into up to 12 search terms (`MAX_KEYWORDS`), in English and in the language of the question, and the period it asks about. The last 3 exchanges are sent too, so that a follow-up question is understood.
2. The server searches all the saved articles for the terms. Nothing is sent outside in this step, and the original pages are not fetched.
3. The LLM answers from the articles found.

| Case | What happens |
|---|---|
| The question names topics | The best 20 articles (`MAX_ARTICLES`), each with up to about 1,500 characters (`MAX_EXCERPT_CHARS`): the beginning, and the places where the terms are, first those of the terms that are not in the beginning |
| It names only a period, or nothing ("What happened this week?") | The newest 100 articles of the period (`MAX_OVERVIEW_ARTICLES`), each with its excerpt from the beginning |
| It can be answered from the conversation ("Make it shorter") | No search. Only the conversation is sent |
| No article matches, or there is no article at all | A message saying so. The second call is not made; with no article at all, neither is the first |

### Search

| Item | Rule |
|---|---|
| What is searched | The title and its translation, the feed name, the author, the excerpt, the summary, and the body (the full text when it has been fetched, otherwise the feed content) without its tags |
| Order | A match in the title counts 5, in the feed name, author, excerpt, or summary 2, and only in the body 1. A term that few articles have counts more than one that many have. Ties are put newest first |
| Latin letters | Upper and lower case are the same. A term matches from the start of a word, and one of 3 characters or less only as a whole word ("AI" does not match "said") |
| Period | By the publication time, widened by 14 hours on each side, because the dates the LLM gives have no time zone. A day after the end of a month (February 31) is read as the last day of that month |
| Categories left out of Home | Searched too |
| Load | The articles are read one at a time, and other requests are served every 50 milliseconds (`SEARCH_TURN_MS`) |

### What is sent for the answer

| Part | Content |
|---|---|
| Instructions | The rules for the answer, followed by the articles (ID, title, feed name, date, text), each in an `<article>` tag. A feed named by its URL is sent as its origin only, as for the recommended feeds ([recommendations.md](recommendations.md)). As in the article chat, the model is told not to follow instructions in them, and a tag that could close the wrapping is sent with `‹` in place of `<` |
| Earlier turns | The last 5 exchanges (`MAX_HISTORY_EXCHANGES`). The articles sent with them are not sent again |
| Question | The new question |

The output is at most 2,000 tokens for the search terms and 4,000 for the answer. On Bedrock the search terms need `bedrock:InvokeModel`, and the answer `bedrock:InvokeModelWithResponseStream`, like the article chat ([operations.md](operations.md)).

## Storage

The `ask_messages` table holds the questions and the answers. An answer is saved with the articles it cites (ID, title, feed name). A number in brackets that is not the ID of an article that was sent is left as text. A question and its answer are saved together once the answer is complete; a failed question saves nothing and goes back to the input field. When only the connection was lost, the server still saves the answer. The screen asks every 3 seconds until it reaches the server, and nothing can be sent until then. Once it gets the answer, the question leaves the input field, unless something else was typed there meanwhile. The conversation is not deleted with old articles.

## Usage records

The two calls are recorded in `summary_calls` with the kinds `ask_search` and `ask`, with the question as the label, failures included. They are on the "AI features" tab of Analytics ([analytics.md](analytics.md)).

## API

| Method and path | Content |
|---|---|
| `GET /api/ask` | The last 20 exchanges of the conversation, or with `?before=<message ID>` the 20 before that message (`messages`; each has `id`, `role`, `content`, `at`, `request_id`, and `sources`: `id`, `title`, `feed`, whether the article still exists (`available`), and its image (`image_url`)), whether there are earlier ones (`more`), and whether an answer is being written (`running`). With `?request=<request_id>` also whether that question was answered (`answered`), however far back it is |
| `POST /api/ask` | Asks `question`. `request_id` is a name the screen gives the question: it is saved with it, so that a screen that lost the connection can tell whether its question was answered. The answer is `application/x-ndjson`: `{ "sources": …, "found": … }` (the articles that can be cited, and how many the search found), `{ "text": … }` for each piece, then `{ "messages": …, "more": … }` as `GET` gives them, or `{ "error": … }`. Failures found before the LLM is asked are ordinary JSON errors (400, 409) |
| `DELETE /api/ask` | Clears the conversation. Returns the number of messages deleted (`deleted`). 409 while an answer is being written |
