# Naname Reader

The specification of each feature is in `docs/en/` (English) and `docs/ja/` (Japanese, the same content). Adding a feature or changing a specification follows the procedure of the `new-feature` skill.

A pull request into `develop` is created, and commits are added to an open one, only with the `create-pr` skill, which runs the reviews and the tests first (a branch that changes no code skips the reviews, and one that changes only `docs/` and Markdown files outside `app/` skips the tests too). The skill starts only when the user types `/create-pr`. When asked in other words for a pull request, or for a push to a branch that has an open pull request into `develop` ("commit and push"), do not push or run `gh pr create` yourself: commit if asked, and ask the user to type `/create-pr`. Any other push (no open pull request, or one into another branch such as `main`) is made when asked, as before. The base branch is `develop`, not `main`.

- Anyone can create a pull request with the skill: it pushes the branch to this repository for who can write to it, and to the fork of the contributor otherwise.
- Whether a branch has an open pull request is checked with `gh pr list --repo <this repository> --head <branch> --base develop --state open --json number,isCrossRepository,headRepositoryOwner` (`<this repository>` is the parent when `origin` is a fork). Count an entry only when its head is where you push: one whose `isCrossRepository` is false when you push to this repository, one whose `isCrossRepository` is true and whose `headRepositoryOwner` is your account when you push to your fork. The others come from another fork that uses the same branch name. If that cannot be run (not signed in, no network), do not push, and say so.
- A command the user types that pushes by its own design, such as `/ship` or `/steward`, is an exception: follow that command, without `/create-pr`.
- The release pull request from `develop` to `main` is outside the skill. Create it directly with `gh pr create --base main --head develop`, and only when the user asks for it in so many words.

## Keep both languages of the docs in step

Whenever you add, change, or remove anything under `docs/en/`, make the same change under `docs/ja/` in the same piece of work, and the other way round. The two must have the same files, sections, tables, and values. Never leave one language updated and the other stale.

## Do not repeat what a document already says

Before adding text to `README.md` or `docs/`, read the whole file and check whether it already says the same thing, also in other words or in another section. If it does, correct or extend that sentence instead of adding a new one. Add a paragraph or a section only for what is not written anywhere in the file.

## After a change, always apply it to the running app

When you change code under `app/` (server, screen, styles), apply it to the running app as part of that same work, without waiting for confirmation.
The procedure for applying depends on `APP_ENV` in `.env`. Before working, check it with `grep '^APP_ENV=' .env` (if there is no such line, it is production mode. Do not read the other lines of `.env`).

### Development mode (`APP_ENV=development`)

The container runs the host's `app/server` and `app/web` directly, so a change is applied the moment it is saved. Do not rebuild.

1. Confirm that the tests and the build pass (how to run them is in "Tests" in `README.md`).
2. With `docker compose logs --tail 5 app`, confirm that the server has restarted and is running (`Naname Reader listening on :3000` must be the last output. If it has stopped with an error, fix it).
3. In the report, write that the change has been applied and that a browser reload is needed.

- Code saved partway also runs as is. So as not to leave a broken state for long, save related changes together.
- When you change dependencies (`app/package.json`, `app/package-lock.json`), `app/Dockerfile`, or `compose.yaml`, rebuild with `docker compose up -d --build app` even in development mode.

### Production mode (`APP_ENV=production`, or not set)

The code is baked into the image, so nothing appears in the running app until it is rebuilt.

1. Confirm that the tests and the build pass.
2. Rebuild with `docker compose up -d --build app`.
3. Confirm the startup with `docker compose logs --tail 5 app`.
4. In the report, write that the change has been applied and that a browser reload is needed.

- If the tests do not pass, do not apply the change, and report that.

### In either mode

- Do not rebuild for changes to `docs/` or `README.md` only.
- Commit, push, and merge only when asked, as before. A push to a branch that has an open pull request into `develop` goes through `/create-pr` (see the top of this file).
