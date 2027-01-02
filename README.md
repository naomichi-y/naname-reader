# Naname Reader

A self-hosted RSS/Atom reader with AI chat, summaries, and translation built in. It answers your questions about the article you are reading, summarizes articles with the LLM you choose, and translates articles with an LLM or a translation service, showing the original next to the translation.

![Asking a question about an article in the chat panel and watching the answer being written](docs/images/screenshot-chat.gif)

**Chat, the feature to try first.** Open the chat on any article and ask what a term means, what the numbers add up to, or what the author left out. The answer appears as it is written, in the language you asked in, with the article still in view. The conversation is saved with the article and is there when you come back. **Ask your articles** in the sidebar answers from everything you have saved, with links to the articles it used.

![Opening an article from Home and summarizing it](docs/images/screenshot-summary.gif)

**Summary.** One click summarizes an article with the LLM you chose, here in the full-text view opened from Home. The summary is saved and reused the next time the article is opened.

![Opening an article from a feed and showing its Japanese translation below the original](docs/images/screenshot-translation.gif)

**Reading and translation.** Pick a feed, open an article, and show the translation below the original. The two panes scroll together, and the boundary can be dragged to change the split. Articles already in your language are detected and left alone.

## Other features

- **Your choice of engine.** Translate with an LLM, Google Cloud Translation, or DeepL. Summarize and chat with any model on Amazon Bedrock (Anthropic, Amazon, OpenAI, and others), with the Anthropic API, or with the OpenAI API. Switch in the settings, and check a model or an engine with one click before you rely on it.
- **Costs you can see.** Every translation, summary, and chat question is recorded. The analytics page shows usage and an estimated cost by month, engine, and model. Translations and summaries are saved and reused, so you pay for them once per article.
- **One container, nothing to configure.** A Node.js server with SQLite inside, started by one `docker run`. No required environment variables, no external database, no search service.
- **Works on AWS without an API key.** Naname Reader calls Bedrock for summaries, chat, and LLM translation, with the instance role on EC2 or with the access key of an IAM user anywhere else. Without Bedrock, one Anthropic or OpenAI API key is enough. Google Cloud Translation and DeepL need their own API key wherever the app runs.
- **Feeds picked for you.** One button asks the LLM for feeds you do not follow yet, based on the articles you opened recently. Only suggestions with a working feed are listed.
- **Articles picked for you.** Home opens with the latest articles. Switch to "AI picks" and the LLM chooses, from your unread articles, the ones close to what you opened recently.
- **A login that is safe from the first minute.** Creating the account needs a one-time code printed to the server log, so nobody else can claim a fresh install. After that, sign in with a password or a passkey; repeated failures are slowed down.

It also has the basics of a reader: full-text extraction, search, bookmarks, a list of recently read articles, categories, OPML import and export, `j` / `k` navigation, light and dark themes, an English and a Japanese UI, and automatic cleanup of old articles (bookmarks are kept).

Naname Reader is built for one person. It has a single account.

## About the name

"Naname" (斜め) is Japanese for "diagonal". It comes from "naname-yomi" (斜め読み, "diagonal reading"), the Japanese word for skimming: running your eyes across a page to pick up the gist. That is how this reader is meant to be used. Skim many feeds with summaries and translations, and read in full only what deserves it.

## Quick start

The easiest way is the image on GitHub Container Registry (for `amd64` and `arm64`; the tags are the version numbers, such as `0.2.0`, and `latest`):

```sh
docker run -d --name naname-reader --restart unless-stopped \
  -p 127.0.0.1:3100:3000 -v naname-reader-data:/data \
  ghcr.io/naomichi-y/naname-reader:latest
```

Open `http://localhost:3100/`. The setup page asks for a code; find it with `docker logs naname-reader 2>&1 | grep setup`, then choose an ID and a password of 10 characters or more. Add feeds with **+ Add feed** in the sidebar or from **Settings**, by site URL, feed URL, or OPML file.

To build from the source instead, which is also how to run the code of a branch or to develop:

```sh
git clone https://github.com/naomichi-y/naname-reader.git
cd naname-reader
cp .env.example .env
docker compose up -d --build
```

The setup code is then in `docker compose logs app | grep setup`.

The login cookie is only sent over HTTPS or on `localhost`. To use Naname Reader from another machine, serve it over HTTPS. Where only you can reach it, `NO_LOGIN_HOSTS` opens it without login ([docs/en/operations.md](docs/en/operations.md)).

## Translation and summary engines

Set what you have in `.env`, a file next to `compose.yaml`, then run `docker compose up -d`. [.env.example](.env.example) lists every variable, with all of them turned off; copy it to `.env` and remove the `#` of the ones you set. With the image, write the variables you set to a file named `.env` (there is no clone to copy the template from: take the names from the link above, without `APP_ENV` and `APP_PORT`, which do nothing with the image), remove the container (`docker rm -f naname-reader`), and run the same `docker run` with `--env-file .env` added; write the values without quotes and without a comment after them. Only the engines you configure can be selected in the settings.

| Engine | Used for | How to enable |
|---|---|---|
| Amazon Bedrock | Translation, summaries, chat | Allow `bedrock:InvokeModel` (and `bedrock:InvokeModelWithResponseStream` for the chat and Ask your articles) on the instance role (off EC2, on the IAM user whose access key is set in `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`). `bedrock:ListInferenceProfiles` adds the model list, and `pricing:GetProducts` adds live prices |
| Anthropic API | Translation, summaries, chat | `ANTHROPIC_API_KEY` |
| DeepL | Translation | `DEEPL_API_KEY` |
| Google Cloud Translation | Translation | `GOOGLE_TRANSLATE_API_KEY` |
| OpenAI API | Translation, summaries, chat | `OPENAI_API_KEY` |

Nothing is chosen at first, so nothing is billed until you pick an LLM model and a translation engine in the settings; until then the summary, chat, and translation icons, the tabs of Home ("AI picks"), and "Ask your articles" and "Recommended feeds" in the sidebar are hidden. Bedrock is called in the region set by `BEDROCK_REGION`. The Anthropic API, the OpenAI API, Google, and DeepL receive the text of the articles you translate, summarize, or ask about. Details are in [docs/en/translation.md](docs/en/translation.md), [docs/en/summary.md](docs/en/summary.md), and [docs/en/chat.md](docs/en/chat.md).

## Documentation

The specification of each feature, the HTTP API, the tables, and operations are in [docs/](docs/en/README.md).

## Development

The server is in `app/server/` and the UI in `app/web/src/`. With `APP_ENV=development` in `.env`, the container runs the code from the host, so saving a file is enough. In the default production mode, rebuild with `docker compose up -d --build app`.

### Tests

You do not need Node.js on the host. No test connects to an external service.

```sh
docker run --rm -v "$PWD/app":/src:ro node:24-slim sh -c '
  mkdir /work && cd /src && cp -r package.json package-lock.json vite.config.js server web test /work/ &&
  cd /work && npm ci --silent && npm test'
```

Browser tests (Playwright):

```sh
docker run --rm --ipc=host -v "$PWD/app":/src:ro mcr.microsoft.com/playwright:v1.66.1-noble sh -c '
  mkdir /work && cd /src && cp -r package.json package-lock.json vite.config.js playwright.config.js server web test e2e /work/ &&
  cd /work && npm ci --silent && npm run test:e2e'
```

Both suites run in GitHub Actions on every pull request. [docs/en/README.md](docs/en/README.md) lists what each test file covers.

## License

MIT. See [LICENSE](LICENSE).
