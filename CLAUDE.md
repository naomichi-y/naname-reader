# Naname Reader

The specification of each feature is in `docs/en/` (English) and `docs/ja/` (Japanese, the same content). Adding a feature or changing a specification follows the procedure of the `new-feature` skill.

## Keep both languages of the docs in step

Whenever you add, change, or remove anything under `docs/en/`, make the same change under `docs/ja/` in the same piece of work, and the other way round. The two must have the same files, sections, tables, and values. Never leave one language updated and the other stale.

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
- Commit, push, and merge only when asked, as before.
