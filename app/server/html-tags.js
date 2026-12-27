const MAX_TAG_CHARS = 4096;

// Scans once from the start. A pattern such as /<meta\s[^>]*>/ takes time proportional to the square of the input when the tags are never closed, and blocks the whole server
export function* tagsOf(html, name) {
  const open = new RegExp(`<${name}\\s`, 'gi');
  let close = -1;
  for (let match = open.exec(html); match; match = open.exec(html)) {
    if (close < match.index) close = html.indexOf('>', match.index);
    if (close < 0) return;
    if (close - match.index >= MAX_TAG_CHARS) continue;
    yield html.slice(match.index, close + 1);
    open.lastIndex = close + 1;
  }
}

export const attrOf = (tag, name) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);
