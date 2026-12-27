# Display language

This is the language in which the interface text (menus, buttons, headings, error messages, and so on) is shown. It has nothing to do with the content of articles. The language in which translations and summaries are written is decided by a separate setting, "Translation language" ([translation.md](translation.md)).

## Setting

It is chosen on the "General" tab of "Settings" (`/settings`). The tab is divided into five groups, each with a heading and its items below it: "Display" ("Theme", "Display language"), "Translation and summaries" ("Translation language", "LLM model", "Translation engine"), "Recommended feeds" ("Articles to use"), "Home" ("Period", "Categories"), and "Articles" ("Keep articles for").

| Item | Specification |
|---|---|
| Initial value | English (`en`) |
| Available languages | Japanese, English (`DISPLAY_LANGUAGES` in `settings.js`) |
| Stored in | The server's `settings` table (`display_language`). One for the whole app, not per browser |
| When changed | The screen is reloaded to switch. The saved translations and summaries are not deleted. The translation language does not change once it has been chosen; until then it follows the display language ([translation.md](translation.md)) |
| Language names in the select boxes | The name of a display language is shown as it is called in that language ("日本語", "English"). The name of a translation language is shown as it is called in the display language ("Japanese" when it is English) |
| Order in the select boxes | Display languages and translation languages are listed in the order of the names shown, compared by the rules of the display language. The same applies to the providers and models of the LLM and to the translation engines, with "Do not use" always first ([summary.md](summary.md), [translation.md](translation.md)) |

## Scope

| Target | Handling |
|---|---|
| Interface text | Shown in the display language. Date and number formats also follow the display language |
| Error messages returned by the server | Shown in the display language |
| Pages such as the one shown when login fails | Shown in the display language |
| Articles, translations, summaries | Not changed |
| Error reasons kept in the Analytics history | Shown as the text recorded at the time |
| Server logs | Written in English, apart from the setup lines, which follow the display language |

## How it works

- The code refers to each text by a message ID, `t('settings.theme.title')`. The text for each language is kept in a table per language (`en.js`, `ja.js`). The screen uses `app/web/src/locales/`, and the server uses `app/server/locales/`. `en.js` is the reference: a message missing from another table is shown in English.
- An ID has the form `area.name` or `area.sub.name` (for example `feeds.add.title`, `api.article.not_found`). It names what the text is for, not its wording, so one text used for two purposes gets two IDs.
- A part that varies within a text is written in the form `{name}` and passed like `t('settings.retention.days', { n: 3 })`.
- When the server returns a page, it puts the display language in `<html lang>`. The screen reads it and renders in the display language from the start, so the other language is never visible partway through loading.
- To add a language, add one line to `DISPLAY_LANGUAGES`, add a table to the two `locales/` directories (copy `en.js` and translate the values), and add it to the list in the two `i18n.js` files. The name shown in the language list is the table's `display_language.name`.

## API

| API | Description |
|---|---|
| `GET /api/settings` | The display language (`display_language`) and the list of available display languages (`display_languages`). Returned together with the translation language, translation engine, and LLM model |
| `PUT /api/settings` | Change the display language (`display_language`). A language that is not available is 400. When sent together with other settings, nothing is changed if any of them is a value that is not available |

## Tests

`i18n.test.js` checks that every message ID in the code is in the English table, that no unused message remains, and that the Japanese table has the same IDs and the same `{name}` parts as the English one. If a message is added or changed and a table is not updated, it fails here.
