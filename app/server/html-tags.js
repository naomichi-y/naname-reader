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

// The end of the tag that starts at the index. A > inside a quoted attribute value does not end it
function tagEnd(html, start) {
  let quote = '';
  let previous = '';
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '>') return i + 1;
    else if ((char === '"' || char === "'") && previous === '=') quote = char;
    if (/\S/.test(char)) previous = char;
  }
  return -1;
}

const HIDDEN = new Set(['script', 'style', 'iframe']);

// Takes out comments, scripts, styles and iframes in one pass. An iframe that is self-closed or never closed loses only its tag: a parser would drop everything after it
export function withoutHidden(html) {
  // Every tag is matched, so that what looks like a tag inside an attribute value is stepped over
  const opens = /<!--|<\/?([a-z][^\s/>]*)/gi;
  const found = {};
  const nextTag = (tag, from) => {
    if (found[tag] === undefined || (found[tag] >= 0 && found[tag] < from)) {
      const pattern = new RegExp(`<${tag}(?=[\\s/>])`, 'gi');
      pattern.lastIndex = from;
      found[tag] = pattern.exec(html)?.index ?? -1;
    }
    return found[tag];
  };
  let out = '';
  let from = 0;
  for (let match = opens.exec(html); match; match = opens.exec(html)) {
    const name = match[1]?.toLowerCase();
    let end;
    if (!name) {
      end = html.indexOf('-->', match.index + 2) + 3;
      if (end < 3) break;
    } else {
      end = tagEnd(html, match.index);
      if (end < 0) break;
      if (match[0][1] === '/' || !HIDDEN.has(name)) {
        opens.lastIndex = end;
        continue;
      }
      let close = nextTag(`/${name}`, end);
      if (name === 'iframe') {
        const next = nextTag(name, end);
        if (html[end - 2] === '/' || (next >= 0 && next < close)) close = -1;
      }
      if (close >= 0) end = html.indexOf('>', close) + 1 || html.length;
      else if (name !== 'iframe') break;
    }
    out += html.slice(from, match.index);
    from = end;
    opens.lastIndex = end;
  }
  return out + html.slice(from);
}
