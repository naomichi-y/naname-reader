# Theme

This is the color scheme of the interface. It has nothing to do with the content of articles or with the other settings.

## Setting

It is chosen on the "General" tab of "Settings" (`/settings`). It is the first item, before "Display language".

The themes are shown as color samples, not as a list. Each sample is a small picture of the screen in that theme's colors (the background, the sidebar, the text, and the accent), with the name under it. The sample of Match system shows Light and Dark side by side. The sample of the theme in use has a frame in the accent color. The samples are radio buttons, so with the keyboard the arrow keys move the choice.

| Item | Specification |
|---|---|
| Available values | Match system (`system`), Light (`light`), Dark (`dark`), Sky (`sky`), Violet (`violet`), Midnight (`midnight`). `THEMES` in `settings.js` |
| Initial value | Match system. Follows the device setting (light or dark) |
| Stored in | The server's `settings` table (`theme`). Like the display language, one for the whole app, not per browser |
| When changed | Switched on the spot, without reloading |
| A saved value that is not available | Treated as Match system |

| Theme | Base | Colors |
|---|---|---|
| Light | Light | White background, green accent |
| Dark | Dark | Dark gray background, green accent |
| Sky | Light | White background, blue accent |
| Violet | Light | White background, purple accent |
| Midnight | Dark | Navy background, blue accent |

Only Match system follows the device setting. The other themes keep their own colors whether the device is light or dark, that each sample shows the colors of its own theme, and that a theme can be chosen with the arrow keys.

## How it works

- When the server returns a page, it puts the theme in `<html data-theme>`. The styles look at this to decide the color scheme, so a different color scheme is never visible partway through loading.
- Colors are held in CSS variables (`--bg`, `--text`, `--accent`, and so on). The light colors are the base, and the dark colors are written with the same values in 2 places: "when the device is dark and the theme is not Light" and "when the theme is Dark" (the top of `styles.css`). When changing a color, fix both.
- Sky, Violet, and Midnight each have one block, `:root[data-theme="<value>"]`, that sets every color variable and `color-scheme`. These blocks come after the dark media query, because they have the same specificity and must win over it on a dark device.
- In every theme, the text and accent colors keep a contrast ratio of at least 4.5 against the background and the panel.
- A sample takes its colors from the same block as the theme: each block also applies to `.theme-chip[data-theme="<value>"]`, so the colors are written once and a sample never shows the colors of the theme in use.
- To add a theme, change 5 places: `THEMES` in `settings.js`, the block in `styles.css` (with the `.theme-chip` selector), `COLOR_SCHEMES` and `PAGE_STYLE` in `auth-page.js`, `themeNames` in `general-settings.jsx`, and the name in both language tables.
- The login-related pages (pages built by the server) cannot read the app's CSS, so `auth-page.js` holds the same colors for every theme, and `<meta name="color-scheme">` makes the browser's default color scheme (light or dark) follow the theme.

## API

| API | Description |
|---|---|
| `GET /api/settings` | The theme (`theme`) and the list of available values (`themes`). Returned together with the other settings |
| `PUT /api/settings` | Change the theme (`theme`). A value that is not available is 400. When sent together with other settings, nothing is changed if any of them is a value that is not available |

## Tests

`api.test.js` checks the initial value, saving, and the rejection of values that are not available. `theme.spec.js` (E2E) checks that the background color changes on the spot when a theme is chosen, that it remains after a reload, that "Match system" follows the device setting, and that Sky, Violet, and Midnight keep their own colors whether the device is light or dark, that each sample shows the colors of its own theme, and that a theme can be chosen with the arrow keys.
