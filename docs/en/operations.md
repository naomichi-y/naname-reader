# Login and operations

This document covers login, environment variables, deployment, and security rules.

## Login

Login uses an ID and a password. There is only one account. If you register a passkey after logging in, you can also log in with the passkey (the "Passkeys" section). Login with a Google account was removed on 2026-12-26 (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `ALLOWED_EMAILS` are not read).

- There are no required settings. The app does not hold the domain it is published on as a setting (`DOMAIN` was removed on 2026-12-26). Only when you set `SESSION_SECRET` yourself and it is shorter than 32 characters does the app stop every page with 503.
- Opening a page while not logged in moves you to login, and returns you to the original page when it finishes. The API returns 401, and the UI moves you to login.
- Only paths within this site are accepted as the return destination. They are interpreted and checked by the same rules as the browser, and anything pointing to an external site is returned to Home.
- The session is held in a signed cookie (`naname_session`, 30 days) and is not stored on the server side. The value used for signing is `SESSION_SECRET`; if it is not set, it is created at the first start and kept in the database (`session_secret` in `settings`).
- The login cookie has `Secure`, so logging in works only when the app is opened over HTTPS (or on `localhost`).
- On the hosts listed in `NO_LOGIN_HOSTS`, the app opens without login (the "Opening without login" section). It is not set at first, so login is required everywhere.
- Undefined paths under `/auth/` return 404.
- Logging out is done from the account menu in the sidebar (`POST /auth/logout`). It changes `token_version`, so every cookie issued so far becomes invalid, and all other devices are logged out too (a copy of the cookie cannot be used afterwards). A request without a valid session changes nothing, and a request from another site gets a 403. The sidebar shows the ID and its initial.

### ID and password

The first time, you register an ID and a password on the setup screen (`/auth/setup`).

| Item | Rule |
|---|---|
| Setup code | While there is no account, a 12-digit code is created at startup and written to the log (the `[setup]` line of `docker compose logs app`, or of `docker logs naname-reader` with the published image; the setup page names both commands). Registration requires this code. This is so that only people who can see the server log can register. It changes on every restart |
| ID | 1 to 64 characters (`LOGIN_MAX_CHARS`) |
| Password | 10 characters or more (`PASSWORD_MIN_CHARS`), up to 200 characters. There are no conditions on the kinds of characters |
| Storage | Stored in the `users` table as a scrypt hash (N=32768, r=8, p=1, 16-byte salt). The parameters and the salt are kept with it |
| Login | The form at `/auth/login`. If the ID or the password is wrong, it returns 401 and does not tell which one is wrong. The password is verified even when the ID is wrong (so that the ID cannot be learned from the time taken) |
| Protection against brute force | After 5 consecutive failures (`FREE_ATTEMPTS`) from the same client, the client is made to wait 30 seconds, doubled on every failure (15 minutes at most). Shared by the setup code, login with the password, and the places that ask for the current password. Cleared on success, and forgotten 1 hour after the last wait ended (`FORGET_AFTER_MS`). The record is only in memory and is lost on restart. The client is the last address in `X-Forwarded-For`: when you serve the app through a proxy, set the proxy to add the address of the connecting client at the end of that header, or the limit does not work per client. IPv6 addresses count as one client for each /64, because one line usually holds a whole /64 and could take a new address for every attempt |
| How failures are counted | One attempt is counted before the password is verified, and the record is cleared if it matches (verification takes time, so if it were counted afterward, all the requests sent at the same time would proceed to verification). Input errors after a correct password (such as a new password that is too short) are not counted |
| Limit of the record | Up to 10,000 clients (`MAX_TRACKED_CLIENTS`). When exceeded, the ones not being made to wait are discarded, oldest first (deleting everything would also lift the restriction on the clients being made to wait) |
| Value of `token_version` | A random number, drawn again every time it has to change. If it started from 1, deleting the account and registering again with the same ID would let the previous cookie pass again; if it went up by one, an old copy of the database would tell the next value |
| Origin of API requests | Every request that is not `GET`, `HEAD`, or `OPTIONS` (the whole `/api/`, and anything else outside `/auth/`) gets the same check as form submissions, in the row below, and a 403 when it fails. A login cookie alone is not enough: `SameSite=Lax` still sends the cookie from a sibling subdomain or from another port of `localhost`, and a `text/plain` POST from there needs no preflight. Added on 2026-12-27 |
| Requests held open | For every request to the API that is not `GET`, `HEAD`, or `OPTIONS`, the session is checked again after the whole body has arrived. A request whose body is held back until after a logout, a password change, or a reset of the account is refused with a 401 |
| Origin of form submissions | 403 unless the `Sec-Fetch-Site` that the browser adds is `same-origin`. `Origin` is not relied on (this app sets `Referrer-Policy` to `no-referrer`, so the browser sends `Origin` as `null` even for a form on the same site). Only when `Sec-Fetch-Site` is absent is `Origin` used for the check, if it is present |
| Changing the ID and the password | From the "Account" tab of the settings (`/settings/account`). Changing the ID (`POST /api/account/login`) and changing the password (`POST /api/account/password`) are separate forms, and the input fields are stacked vertically under the item name. Both require the current password. Either change also changes `token_version`, and all issued cookies become invalid (the screen that made the change is given a new cookie). The session is checked again just before the change |
| When you forget it | Run `docker compose exec app node server/reset-account.js` on the server to delete the account, and open `/auth/setup`. A new code appears in the log, and you can register again. Feeds and articles are not deleted. The registered passkeys are deleted |

- Once registration is done, the setup screen is closed (opening it moves you to login).
- The pages for setup, login, after logout, and so on are generated by the server. Their look is matched to the screens of the app (the same colors, input fields, and buttons; they also follow the theme), and the logo is shown at the top. The CSS of the UI cannot be read without logging in, so the styles needed are held in `auth-page.js` (when you change a color, fix both it and `styles.css`).
- There is no two-factor authentication. As a way in that is stronger than a password, you can add passkeys (the next section).

### Profile icon

An image can be set as the icon of the account. It is shown in place of the first letter of the ID, in the account button at the bottom of the sidebar.

| Item | Specification |
|---|---|
| Where it is set | "Profile icon" at the top of the "Account" tab of the settings. "Choose image" saves the chosen image at once, and choosing another replaces it. No password is asked |
| Images that can be chosen | PNG, JPEG, WebP |
| Processing in the browser | The center is cropped to a square, reduced or enlarged to 256 × 256 pixels (`ICON_SIZE_PX` in `account.jsx`), and sent as PNG. The original file is not sent |
| Check on the server | The type is decided from the first bytes of the content, not from what the browser declares. Anything other than PNG, JPEG, and WebP (SVG, HTML, GIF, and so on) is 400. This is because the image is served back from this site |
| Size limit | 512 KB (`ICON_MAX_BYTES` in `auth.js`). Over it, 413 |
| Storage | The `users` table (`icon`, `icon_type`, `icon_updated_at`). An account created before this feature has no icon |
| Removing | "Remove" (shown only when an icon is set). The first letter of the ID is shown again |
| When the account is deleted | The icon is deleted with it (`reset-account.js`) |

| API | Content |
|---|---|
| `GET /api/me` | The ID (`login`) and the version of the icon (`icon`; the time it was saved, or null when there is none). The UI adds the version to the URL of the image, so that a replaced icon is not shown from the browser's cache. `login_required` is false on a host that opens without login |
| `GET /api/account/icon` | The image. 404 when there is none |
| `PUT /api/account/icon` | Saves the image sent as the body, and returns the new version (`icon`) |
| `DELETE /api/account/icon` | Removes the icon |

### Opening without login

When only you can reach the app (your own computer, a private network such as a tailnet), the login can be left out by listing the host names of the app in `NO_LOGIN_HOSTS`, such as `localhost,reader.example.ts.net`.

| Item | Specification |
|---|---|
| Which requests | Those whose host name is in the list. The whole name has to match (a subdomain is another host); the case and the port make no difference. Any other host asks for login as before |
| Why a list of hosts | With a plain on/off switch, any site could point its own domain at the address of the app (DNS rebinding) and read it through your browser |
| What it does not protect | The host name is not proof of who is asking: anyone who can reach the app on a listed host can read and change everything in it, and use the billed translation, summary, and chat. Do not list a host that is open to the internet |
| The account | Not needed, and an existing one is kept. "Log out" and the "Account" tab of the settings are hidden, and `/settings/account` shows "General". `/api/account/` still requires login, except for showing the icon. Without an account, the sidebar shows "Naname Reader" in place of the ID |
| Behind a reverse proxy | Do not list `localhost` when a proxy serves the app to others: depending on its settings, the proxy passes every request on with `localhost` as the host name, and everyone would get in without login. As a safeguard, login is required on `localhost`, `*.localhost`, `127.*`, and `[::1]` when the request has a header that proxies add (`Forwarded`, `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Real-IP`, `Via`), but a proxy that adds none of them cannot be noticed. List the name that the proxy is opened on, and have the proxy pass the host name on |
| Requests from another site | Requests other than `GET`, `HEAD`, and `OPTIONS` are refused with a 403, as with login. Here they are also refused when they have neither `Sec-Fetch-Site` nor `Origin` (a command such as `curl` has to add one), because no login cookie stands behind this check. `GET`, `HEAD`, and `OPTIONS` are not checked: a request of another site is answered, and it is the browser that keeps that site from reading the answer |

### Passkeys

This is one more way in that you can add to the account. You can log in with just the fingerprint, face, or PIN of the device. The private key is on the user's device, and the server holds only the public key.

| Item | Rule |
|---|---|
| Registration | From "Passkeys" in the "Account" tab of the settings. Requires a name (up to 50 characters) and the current password. The password is checked first, and the device is made to create a key only when it matches |
| Number | Up to 10 (`MAX_PASSKEYS`). The same device cannot be registered twice |
| Login | "Sign in with a passkey" is shown on the login screen only when there is at least one passkey. Entering the ID is not needed (because the key is stored on the device) |
| User verification | User verification on the device (fingerprint, face, or PIN) is required for both registration and login. This is so that a person who picks up the device cannot get in as is |
| Domain | A key is tied to the domain that was open when it was registered (the host name the request was addressed to). The origin at registration (`https://hostname`) is remembered with the key (`passkeys.origin`), and at login only a signature made at that origin passes. If you change the domain, the registered passkeys can no longer be used and have to be registered again |
| When opened on another domain | If there is no passkey registered on that domain, "Sign in with a passkey" is not shown |
| Keys from before the origin was remembered | A key registered before the `origin` column existed remembers the origin of the first successful login |
| Challenge | The random value to be signed is held in a short-lived signed cookie (`naname_webauthn`, 5 minutes). One that has been used once is remembered until it expires, and the same response does not pass even if it is sent again. A login challenge counts as used only when the passkey exists: an attempt with an unknown key is refused in any case, and remembering those would let anyone fill the memory |
| How failures are counted | Login with a passkey is not slowed down and its failures are not counted: a signature cannot be guessed, and otherwise others at the same address could keep the owner out by failing on purpose. A successful one does not clear the wrong passwords counted so far, or someone who has a passkey could guess the password without waiting. A wrong password at registration or deletion is counted in the same record as login |
| Deletion | From the list in the "Account" tab. Requires the current password, so that someone who merely gets to use a logged-in screen cannot delete the keys and log the owner out. Even after deleting, you can get in with the ID and the password. Deleting changes `token_version`, so every other device is logged out, whichever way it logged in (the device that deleted the passkey stays logged in) |
| Renaming | "Rename" in the list changes the name in place (up to 50 characters, cannot be empty). The password is not asked for. Only the name changes; the key keeps working |
| When you lose it | Log in with the ID and the password, and delete the passkey of the lost device. This also ends the login that the lost device still had |
| Validity period of the login | The same cookie as login with a password (30 days). Changing the ID or the password also ends the login of the devices that got in with a passkey (the passkeys themselves remain). When the password is changed, the screen says how many passkeys still work and asks to check the list, because someone who knew the old password could have registered one |
| Browser-side processing | The button on the login screen is driven by `/auth/passkey.js` (it is a separate file because the CSP blocks scripts inside the page). Only the standard APIs of the browser are used |
| Verification of the signature | Left to `@simplewebauthn/server` (if the verification steps were written by hand, a mistake would let authentication be bypassed) |
| Accepted origins | Only `https://`. Only when the host name is `localhost` is `http://` also accepted (localhost is the only place where browsers allow passkeys over http) |

The API is as follows.

| API | Content |
|---|---|
| `GET /api/account/passkeys` | The list (name, time of registration, time last used) and the limit. The key ID and the public key are not returned |
| `POST /api/account/passkeys/options` | Step 1 of registration. Checks the current password (`current`) and returns the registration options |
| `POST /api/account/passkeys` | Step 2 of registration. Checks the response of the device (`response`) and saves it with `name` |
| `PATCH /api/account/passkeys/:id` | Changes the name to `name`. 400 if it is empty |
| `DELETE /api/account/passkeys/:id` | Deletion. Checks the current password (`current`). Logs every other device out and gives this one a new cookie |
| `POST /auth/passkey/options` | Step 1 of login (can be called without logging in). 400 if there is no passkey at all |
| `POST /auth/passkey` | Step 2 of login. Checks the signature, logs the user in, and returns the return destination (`next`. Only within this site) |

## Environment variables

They are written in `.env`, next to `compose.yaml` (the template is `.env.example`). In the template, every variable except `APP_ENV` is commented out with `#`, so the defaults below apply. To set a variable, remove the `#` and write the value.

| Variable | Required | Default | Content |
|---|---|---|---|
| `APP_ENV` | | `production` | How the app runs. `production` (production mode) or `development` (development mode). See "Deployment" below |
| `APP_PORT` | | `3100` | The port the app listens on (`127.0.0.1` only, HTTP) |
| `SESSION_SECRET` | | Created automatically | The value used to sign cookies (32 characters or more). If not set, it is created at the first start and kept in the database. Changing it ends everyone's login |
| `NO_LOGIN_HOSTS` | | None | The host names on which the app opens without login, separated by commas (a port is ignored). If not set, login is always required. See "Opening without login" above |
| `BEDROCK_REGION` | | Same as `AWS_REGION` | The region in which Bedrock is called |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | | None | The access key of an IAM user, for calling Amazon Bedrock where there is no EC2 instance role. Set both. If not set, the instance role is used |
| `ANTHROPIC_API_KEY` | | None | The API key of Anthropic. When set, Anthropic models can be chosen as the LLM model (the list is fetched from the Anthropic API) |
| `OPENAI_API_KEY` | | None | The API key of OpenAI. When set, OpenAI models can be chosen as the LLM model (the list is fetched from the OpenAI API) |
| `GOOGLE_TRANSLATE_API_KEY` | | None | The API key of Google Cloud Translation. When set, it can be chosen as the translation engine |
| `DEEPL_API_KEY` | | None | The key of the DeepL API. When set, it can be chosen as the translation engine. A key of the free plan ends with `:fx` |


At first, neither a translation engine ([translation.md](translation.md)) nor an LLM model ([summary.md](summary.md)) is chosen, and nothing is called until they are chosen in the settings. Anthropic models can be chosen only when `ANTHROPIC_API_KEY` is set, and they send the content of articles to the Anthropic API. OpenAI models can be chosen only when `OPENAI_API_KEY` is set, and they send the content of articles to the OpenAI API. Google Cloud Translation and DeepL can be chosen only when the API keys above are set, and they send the content of articles to services outside AWS.

Amazon Bedrock, used for summarization and for translation by an LLM, is called with the instance role. Authentication is by the EC2 instance role, and no key needs to be set (to run the app where there is no instance role, see "Calling Amazon Bedrock from outside EC2" below). The region is decided by `BEDROCK_REGION` (`AWS_REGION` in `compose.yaml` if not set). The role needs the `bedrock:InvokeModel` permission. The article chat ([chat.md](chat.md)) and the questions to all articles ([ask.md](ask.md)) receive their answers as a stream, so they also need `bedrock:InvokeModelWithResponseStream` on the same resources; without it, summaries and translations work and only these two fail with a permission error. Also allow `bedrock:ListInferenceProfiles`, which is for fetching the list of models (the app runs without it, but only Claude Sonnet 5.6 can be chosen). The resources are both the inference profile (`arn:aws:bedrock:<region>:<account ID>:inference-profile/global.anthropic.claude-sonnet-5-6`) and the model behind it (`arn:aws:bedrock:*::foundation-model/anthropic.claude-sonnet-5-6`). The model to use is chosen not by an environment variable but in the settings of the UI (LLM model) ([summary.md](summary.md)). To use another model in the list, add the inference profile of that model and the model behind it to the resources of `bedrock:InvokeModel` as well (models other than Claude use the same permission and are called with the Converse API. Some of them need model access to be enabled in the Bedrock console beforehand).

The unit prices for the estimated cost of Amazon Bedrock are taken from the AWS price list ("AWS unit prices" in [analytics.md](analytics.md)). The role needs the `pricing:GetProducts` permission. The app runs without it, but the cost is calculated with the default unit prices.

### Calling Amazon Bedrock from outside EC2

Where there is no instance role (a local machine, a server of another cloud), set the access key of an IAM user in `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.

| Item | Content |
|---|---|
| When it is used | When both variables are set. They take priority over the instance role, also on EC2 |
| When not set | The instance role is used, as before |
| What is called with it | Everything the app calls on AWS: Bedrock (invoking models, the list of models) and the AWS price list |
| Permissions of the IAM user | The same as those of the role above: `bedrock:InvokeModel`, `bedrock:InvokeModelWithResponseStream`, `bedrock:ListInferenceProfiles`, `pricing:GetProducts` |
| Applying a change | Restart the container (`docker compose up -d app`) |

An access key does not expire, so anyone who obtains it can call Bedrock at your cost until it is deleted. Create an IAM user only for this app, allow only the permissions above, and, when the server has a fixed IP address, limit the policy to that address with the `aws:SourceIp` condition. Replace the key regularly.

## Deployment

How `app` runs is decided by `APP_ENV` in `.env`. `compose.yaml` builds the image from the stage of the same name in `app/Dockerfile`.

| `APP_ENV` | Where the code is | When you change the code |
|---|---|---|
| `production` (production mode. Also when not set) | Baked into the image (the server and the built UI) | Rebuild with `docker compose up -d --build app` |
| `development` (development mode) | `app/server`, `app/web`, and `app/vite.config.js` on the host are mounted read-only at `/src` in the container | Takes effect just by saving. The server restarts (`node --watch`), and the UI is rebuilt (`vite build --watch`) |

```sh
docker compose up -d --build app   # Rebuild (applying changes in production mode, switching modes, changing dependencies)
docker compose logs --tail 20 app  # Check the startup
```

- After switching modes, rebuild with `docker compose up -d --build app`.
- Even in development mode, rebuild when you change the dependencies (`package.json`, `package-lock.json`), `Dockerfile`, or `compose.yaml` (because the dependencies are inside the image). When you change only a value in `.env`, apply it with `docker compose up -d` in either mode.
- In development mode, the server restarts on every save. On every restart the startup processing runs (fetching feeds, fetching the list of models and the unit prices), and any translation or summarization in progress is interrupted. When it could not start because of a syntax error or the like, it waits for the next save and starts again (the error appears in `docker compose logs app`).
- The UI in development mode is the same build as production (`vite build`), and is replaced about 1 second after saving. It is not applied to the browser automatically, so reload it.
- The container in production mode also gets the same mounts, but it runs on the code baked into `/app` and does not look at `/src`.
- Development mode includes the development dependencies, and half-finished code that has been saved runs as it is. For an environment that you keep using without touching it, production mode is the better fit.
- The data is in `/data/naname-reader.db` on the `app_data` volume. It is not lost when the container is rebuilt.
- Tables and columns are added by `db.js` at startup. No separate migration work is needed.
- The HTML of the UI and the API responses are not kept by the browser (`no-store`), so that what was on the screen cannot be shown again after logout, and the files under `/assets/` are kept for a long time because the hash of the content is in the file name. After applying a change, reloading the browser gives you the new UI.

### Published image

Pushing a tag of the form `v1.2.3` on a commit of `main` runs the workflow `.github/workflows/publish.yml`, which builds the production stage of `app/Dockerfile` and pushes it to GitHub Container Registry as `ghcr.io/naomichi-y/naname-reader`.

| Item | Content |
|---|---|
| Architectures | `amd64` and `arm64`, each built on a runner of its own architecture and joined under one tag |
| Tags | The version without the `v` (`1.2.3`), and `latest`. `latest` goes only to the highest release among the tags: a pre-release (`v1.2.3-rc.1`) and a fix tagged later on an older line get only their version. After a run moves `latest`, it reads the tags once more and moves `latest` on to a higher release that was published in the meantime |
| A version that is already published | The published image stays as it is, and a changed release gets a new version. Published from another commit, the workflow fails before it builds; the check is made once more just before the tags are given, and there it fails after the build (the two builds stay in the package without a tag). Published from the same commit (the run is started again), nothing is built and only `latest` is finished. The run also fails when the registry cannot say whether the version is published (any answer other than "found" or "not found") |
| A tag that starts with `v` but has another form (also a number with a leading zero, such as `v1.02.3` or `v1.2.3-rc.01`), longer than the 128 characters an image tag holds, or on a commit that is not on `main` | The workflow fails before it builds, and nothing is pushed. A tag that does not start with `v` (`1.2.3`) does not start the workflow at all |
| Credentials | The `GITHUB_TOKEN` of the run, with `packages: write`. No secret needs to be set |
| Running it | `docker run -d --name naname-reader --restart unless-stopped -p 127.0.0.1:3100:3000 -v naname-reader-data:/data ghcr.io/naomichi-y/naname-reader:latest`. The variables are passed with `--env-file .env` (write the values without quotes and without a comment after them: unlike `docker compose`, `docker run` keeps both as part of the value). The data is in the volume mounted at `/data`. To upgrade, run `docker pull`, remove the container with `docker rm -f naname-reader`, and run the same `docker run` again (a restart keeps the old image) |

- The image has only the production mode: `APP_ENV` and `APP_PORT` are read by `compose.yaml`, not by the app, so they do nothing here (the port is chosen with `-p`).
- The commands of this document written as `docker compose exec app …` and `docker compose logs app` become `docker exec naname-reader …` and `docker logs naname-reader`. Where it says to apply a change of `.env` with `docker compose up -d`, remove the container and run `docker run` again, as for an upgrade.
- When a run of the workflow fails, run it again (all jobs or only the failed ones), or delete the tag. A release tag left without its image keeps `latest` away from every lower release; after deleting it, run the workflow of the highest remaining release again to give it `latest` (when that run is too old to be started again, delete its tag and push it again on the same commit: nothing is built, and `latest` is finished). The run of a release that is not the highest says in a notice that `latest` was left where it was, with the higher tag. The run of a release whose tag is deleted before the tags are given fails and tags nothing; deleted after `latest` moved to it, the run fails and says to run the highest remaining release again.
- An install that ran with `docker compose` has its data in the volume of compose, not in `naname-reader-data`. To keep the data, stop the compose app and mount that volume instead (`-v <name>:/data`, with the name ending in `_app_data` in `docker volume ls`).
- The package is public, like the repository: the first push of the workflow created it that way, and the image can be pulled without signing in.

## Scheduled jobs

| Job | Interval |
|---|---|
| Fetching feeds | 5 seconds after startup, then every 15 minutes |
| Fetching the lists of Bedrock, Anthropic, and OpenAI models, fetching the unit prices from the AWS price list | At startup, then every 24 hours |
| Cleaning up old data | 1 minute after startup, then every 24 hours |

### Cleaning up old data

Articles and usage records keep growing, so those past their period are deleted (`cleanup.js`). What has been deleted cannot be restored.

| Target | Condition for deletion |
|---|---|
| Articles | Those for which the "Keep articles for" period in the settings has passed since they were taken in (`created_at`), whether read or unread. Reading an article or marking it as unread again does not extend the period. There is no limit on the number of articles. The translation, the summary, and the chat are deleted with them. The period is chosen from 30, 60, 90, 180, or 365 days, or "Never delete" (`ARTICLE_RETENTION_CHOICES`), and is initially 90 days |
| Articles of a feed that takes up more than 200 MB (`FEED_MAX_BYTES`) | The oldest by the time they were taken in, until the rest fits. Of articles taken in together, the ones published first go first, and without dates the ones further down in the feed. The text saved for each article is counted, with its full text, translation, and summary; bookmarked articles are not counted. This applies whatever the period, also with "Never delete", and it is checked each time new articles of the feed are saved as well as at the cleanup. It keeps one feed that publishes huge articles from filling the disk; an ordinary feed stays far below it |
| Articles that are not deleted | Bookmarked articles. Even if an article was published long ago, it is kept for that period after it was taken in |
| An install from before 2026-12-27 | Until then, unread articles were never deleted, and a read article counted from when it was read. From then on the period already chosen applies to every article from when it was taken in, so the first cleanup after the update can also delete articles read recently ("Never delete" stays as it is) |
| Usage records of translation, summarization, recommended feeds, and AI picks | Those before the beginning (Japan time) of the month 13 months ago (`USAGE_RETENTION_MONTHS`). They are not cut in the middle of a month, so that the monthly totals do not become partial |

- A deleted article is not taken in again even if it is still in the feed (it is remembered in `removed_articles`). This is because taking it in again would bring it back as unread. The newest 10,000 for each feed are remembered (`MAX_REMOVED_PER_FEED`; those deleted at the same time are kept or forgotten together, so there can be more); an article older than those that is still in the feed comes back as unread. When a feed is deleted, what was remembered for it is deleted too.
- The ID of a deleted article or feed is never given to another one (the last IDs used are kept in `last_article_id` and `last_feed_id` of `settings`). Otherwise a summary or full text still being made for the deleted article could be saved to a new one, and a fetch still running for the deleted feed could add its articles to a new feed.
- On a run in which something was deleted, the count is written to the log (the `cleanup:` line).
- The period for articles is changed in "General" in the settings (`article_retention_days` in `settings`. The API is `article_retention_days` of `PUT /api/settings`). What falls outside a shortened period is deleted at the next cleanup. The period for usage records is a constant in `cleanup.js`.

## Security rules

### Fetching external URLs

Any processing in which the server goes to fetch a registered URL, such as a feed, an original article, or an icon, always goes through `safeFetch` in `net.js`.

- Only `http` and `https` are accepted.
- Access to internal networks (localhost, private addresses, link-local, the EC2 metadata, and so on) is rejected. So are the IPv6 ranges that carry an IPv4 address inside (NAT64, 6to4, Teredo).
- The address is checked twice: before the communication, and when actually connecting. Even if the DNS answer is swapped for an internal address after the check, no connection is made.
- Redirects are checked one hop at a time and followed up to 5 times. A redirect to a URL over 2,048 characters is refused.
- There are limits on the size of the response (5MB by default) and the time (15 seconds by default).

### Parsing what was fetched

A crafted feed or page can keep a parser busy for minutes or use up the memory, which would stop the whole app. So feeds, pages for the full text, OPML files, the splitting of a body for translation, the sanitizing of the translation, and the text given to the LLM for a summary or a chat are processed in a worker thread (`parse.js`, `parse-worker.js`, `parse-tasks.js`), never on the main thread.

| Item | Limit |
|---|---|
| Time for one document | 10 seconds (`PARSE_TIMEOUT_MS`) |
| Memory of one worker | 512MB (`PARSE_MEMORY_MB`) |
| Workers at a time | 2 (`MAX_WORKERS`). The rest wait their turn. An idle worker ends after 1 minute |
| URL | 2,048 characters (`MAX_URL_CHARS` in `limits.js`). A longer one is dropped: the link, the image, or the address of the site is left out |
| `guid` of an article | 2,048 characters (`GUID_MAX_CHARS`). A longer one makes the fetch of the feed fail ([feeds.md](feeds.md)) |
| Title | 1,000 characters (`TITLE_MAX_CHARS`) |
| Author | 200 characters (`AUTHOR_MAX_CHARS`) |
| Folder name in an OPML file | 100 characters (`CATEGORY_NAME_MAX_CHARS`), the same as the name of a category |
| HTML after sanitizing | 10 million characters for one page, or for all the articles taken in from one feed together (`HTML_MAX_CHARS`). Each link becomes an absolute URL, so a small document can grow a lot |

- When the time or the memory is exceeded, the worker is ended. Then, and when the HTML after sanitizing is too long, the document counts as failed ("The page or feed is too large or too complex to read"). A feed waits like after any other failure ([feeds.md](feeds.md)), and an article shows the content of the feed ([articles.md](articles.md)).
- A new parser is made for each document. After some broken documents, a parser used again never answers for the next one, and the fetching of every feed stopped.
- Add processing of markup from outside to `parse-tasks.js`, and do not import `db.js` there (each worker would open the database).

### HTML taken in

The body of a feed, the extracted full text, and the translated HTML are sanitized with `cleanHtml` in `sanitize.js` before being saved.

- The length of the result is limited ("Parsing what was fetched" above). For a translation, the length of the original is added to the limit, and one that is longer still fails.
- Only the allowed tags and attributes are kept. Scripts and event attributes are not kept.
- Links are converted to absolute URLs and made to open in a new tab (`rel="noopener noreferrer"`).
- Images are converted to absolute URLs and made to load lazily. An image left with no URL is removed.
- The content of an `iframe` is removed together with it. When it is self-closed or never closed, only the tag is removed.
- Each URL in the `srcset` of a `<source>` in a `<picture>` is converted to an absolute URL too (`data-srcset` is used when present). A URL that is not `http` or `https` is dropped, as is one whose size (`2x`, `300w`) cannot be read, and a `<source>` left with no URL is removed. HTML saved before 2026-12-27 is not corrected.

### Response headers

Only the files under `/assets/` are cached for a long time (1 year, `immutable`). A redirect to the login page or an HTML page returned there is not.

Every response gets `Content-Security-Policy` (scripts from the same origin only, external images and videos allowed, embedding in frames forbidden), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security` (1 year. From the next time on, the browser opens the app over HTTPS from the start), and `X-Robots-Tag: noindex` (keeps it out of search engines). The request body is accepted up to 5MB (`MAX_BODY_BYTES`), and 413 is returned when it is exceeded.

## Data

The SQLite tables are as follows. They are defined in `app/server/db.js`.

| Table | Content |
|---|---|
| `categories` | Categories |
| `feeds` | Feeds (URL, name, category, icon, the time of the last fetch and its error, the `ETag` and `Last-Modified` of the last success, the number of failures in a row and the time until which the automatic fetch waits) |
| `articles` | Articles (body, full text, translation, summary, the source language and the languages of the translation and the summary, thumbnail, whether the translation was cut partway, the times of being read and bookmarked, how it became read) |
| `settings` | The settings that can be changed in the UI (display language, translation language, translation engine, LLM model, the period of Home, the categories left out of Home, the number of articles used for recommended feeds, the period for keeping articles), the lists of models fetched from the APIs (`bedrock_models`, `anthropic_models`, `openai_models`), the result of the last search for recommended feeds (`feed_recommendations`), the last AI picks on Home (`article_recommendations`), the last article ID and feed ID used (`last_article_id`, `last_feed_id`), and the automatically created value for signing cookies (`session_secret`) |
| `removed_articles` | The feed and the `guid` of articles deleted by the cleanup or by the size limit (remembered so that they are not taken in again) |
| `hidden_feeds` | The feeds hidden from the recommended feeds (URL, name, URL of the site, icon, the time they were hidden; [recommendations.md](recommendations.md)) |
| `users` | The account (one row only). ID, password hash, `token_version`, the profile icon (the image, its type, the time it was saved) |
| `passkeys` | The registered passkeys. The key ID decided by the device, the public key, the signature count, name, time of registration, time last used |
| `translate_calls` | The record of translations (translation engine, number of characters, number of requests. For the LLM, also the model and the input and output token counts) |
| `summary_calls` | The record of summaries, searches for recommended feeds, AI picks, chat questions, and questions to all articles requested from the LLM (kind, model, input and output token counts) |
| `chat_messages` | The saved chat of each article (article, `user` or `assistant`, text, time). Deleted with the article |
| `ask_messages` | The conversation of the questions to all articles (`user` or `assistant`, text, the cited articles, time, the name the screen gave a question; [ask.md](ask.md)) |

The tables from when the X feature existed (`x_keywords`, `x_posts`, `x_api_calls`) are deleted at startup.
