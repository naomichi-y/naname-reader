import { getDisplayLanguage, getTheme } from './settings.js';

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

const COLOR_SCHEMES = { system: 'light dark', light: 'light', dark: 'dark', violet: 'light', sky: 'light', midnight: 'dark' };

// The app's CSS cannot be read without logging in, so only what is needed is written here (when changing colors, update both web/src/styles.css and here)
const DARK_COLORS = '--bg:#17191c;--panel:#1e2125;--border:#2e3238;--text:#e6e8eb;--muted:#98a1ad;--accent:#6cc48d;--error:#f2b8b5';
const PAGE_STYLE = `:root{--bg:#fff;--panel:#f6f7f8;--border:#e3e5e8;--text:#1d2125;--muted:#6b7480;--accent:#2b7a4b;--error:#b3261e;color-scheme:light dark}
:root[data-theme="light"]{color-scheme:light}
:root[data-theme="dark"]{color-scheme:dark;${DARK_COLORS}}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK_COLORS}}}
:root[data-theme="violet"]{color-scheme:light;--bg:#fff;--panel:#f6f5fa;--border:#e2dfec;--text:#1f1d2b;--muted:#6a6680;--accent:#6a3fc0;--error:#b3261e}
:root[data-theme="sky"]{color-scheme:light;--bg:#fff;--panel:#f3f6fa;--border:#dde3ec;--text:#1a2230;--muted:#64708a;--accent:#2563b8;--error:#b3261e}
:root[data-theme="midnight"]{color-scheme:dark;--bg:#131a26;--panel:#19212f;--border:#2a3547;--text:#e3e8f0;--muted:#93a0b5;--accent:#7aa7f0;--error:#f2b8b5}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:10vh 16px 32px;background:var(--panel);color:var(--text);font:14px/1.6 system-ui,-apple-system,'Hiragino Sans','Noto Sans JP',sans-serif}
.brand{display:flex;align-items:center;gap:8px;margin-bottom:20px}
.brand svg{width:30px;height:30px;fill:var(--accent)}
.brand span{font-size:22px;letter-spacing:-0.01em}
.brand strong{font-weight:700;color:var(--accent)}
main{width:100%;max-width:380px;padding:24px 28px 28px;background:var(--bg);border:1px solid var(--border);border-radius:10px}
h1{margin:0 0 12px;font-size:17px;font-weight:600}
p{margin:0 0 12px}
form{display:flex;flex-direction:column}
label{margin:12px 0 4px;font-size:13px;color:var(--muted)}
input{width:100%;padding:7px 10px;font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:6px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
button{width:100%;margin-top:20px;padding:8px 12px;font:inherit;font-weight:600;cursor:pointer;color:var(--bg);background:var(--accent);border:1px solid var(--accent);border-radius:6px}
button.secondary{margin-top:0;color:var(--text);background:none;border-color:var(--border)}
button:disabled{cursor:default;opacity:.5}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
.error{color:var(--error);font-size:13px}
.note{margin:4px 0 0;font-size:12px;color:var(--muted)}
.or{display:flex;align-items:center;gap:12px;margin:20px 0 16px;font-size:12px;color:var(--muted)}
.or::before,.or::after{content:"";flex:1;border-top:1px solid var(--border)}
main>:last-child{margin-bottom:0}`;
const BRAND = `<div class="brand"><svg viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(8 0) skewX(-14)"><rect x="8" y="8" width="6" height="48" rx="3"/><rect x="20" y="10" width="36" height="11" rx="4"/><rect x="20" y="26.5" width="28" height="11" rx="4" opacity="0.5"/><rect x="20" y="43" width="18" height="11" rx="4" opacity="0.28"/></g></svg><span>Naname <strong>Reader</strong></span></div>`;

export const page = (c, status, title, message, link, body = '') =>
  c.html(
    `<!doctype html><html lang="${getDisplayLanguage()}" data-theme="${getTheme()}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${COLOR_SCHEMES[getTheme()]}">
<title>${title} - Naname Reader</title>
<style>${PAGE_STYLE}</style>
<body>${BRAND}<main>
<h1>${title}</h1>${message ? `<p>${message}</p>` : ''}${body}${link ? `<p><a href="${link.href}">${link.text}</a></p>` : ''}</main></body></html>`,
    status,
  );

export const field = (label, name, attrs = '') => `<label for="${name}">${label}</label><input id="${name}" name="${name}" ${attrs}>`;
export const errorLine = (message) => (message ? `<p class="error" role="alert">${escapeHtml(message)}</p>` : '');
