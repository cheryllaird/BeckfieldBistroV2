// Reads the few things URL extraction needs from a fetched page. The page is
// untrusted and can be 2 MB, so every scan here goes through the text once: a
// regex that looks ahead for a missing ">" or closing tag starts again at every
// "<", and a crafted page could hold the function until it timed out.

/** Removes tags, putting `replacement` where each one was. */
export function stripTags(text: string, replacement = ' '): string {
  // After the last ">" nothing can be a tag, so don't search there
  const end = text.lastIndexOf('>') + 1;
  return text.slice(0, end).replace(/<[^>]+>/g, replacement) + text.slice(end);
}

/** The opening tags with this name: their text, and where each one ends. */
function* openingTags(html: string, name: string): Generator<{ tag: string; end: number }> {
  const start = new RegExp(`<${name}\\b`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = start.exec(html)) !== null) {
    const close = html.indexOf('>', start.lastIndex);
    if (close === -1) return;
    start.lastIndex = close + 1;
    yield { tag: html.slice(match.index, close + 1), end: close + 1 };
  }
}

/** Every node in the page's JSON-LD blocks, in order. Malformed blocks are skipped. */
export function jsonLdNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const closing = /<\/script>/gi;
  for (const { tag, end } of openingTags(html, 'script')) {
    if (end < closing.lastIndex || !/type=["']application\/ld\+json["']/i.test(tag)) continue;
    closing.lastIndex = end;
    const close = closing.exec(html);
    if (!close) break;
    try {
      const data = JSON.parse(html.slice(end, close.index)) as unknown;
      const graph = (data as Record<string, unknown> | null)?.['@graph'];
      const items: unknown[] = Array.isArray(data) ? data : Array.isArray(graph) ? graph : [data];
      for (const item of items) {
        if (item && typeof item === 'object') nodes.push(item as Record<string, unknown>);
      }
    } catch {
      /* skip malformed JSON-LD */
    }
  }
  return nodes;
}

/** The content of the first `<meta>` tag whose property (or name) is `key`, or ''. */
export function metaContent(html: string, key: string): string {
  const keyed = new RegExp(`(?:name|property)=["']${key}["']`, 'i');
  for (const { tag } of openingTags(html, 'meta')) {
    const content = keyed.test(tag) && tag.match(/\scontent=["']([^"']+)["']/i)?.[1];
    if (content) return content;
  }
  return '';
}

/** Drops elements whose content isn't shown. One that is never closed is kept. */
export function dropHidden(html: string): string {
  const open = /<(script|style|noscript|head)\b/gi;
  const unclosed = new Set<string>();
  let out = '';
  let kept = 0;
  let match: RegExpExecArray | null;
  while ((match = open.exec(html)) !== null) {
    const name = match[1].toLowerCase();
    if (unclosed.has(name)) continue;
    const closing = new RegExp(`</${name}>`, 'gi');
    closing.lastIndex = open.lastIndex;
    if (!closing.exec(html)) {
      unclosed.add(name);
      continue;
    }
    out += `${html.slice(kept, match.index)} `;
    kept = closing.lastIndex;
    open.lastIndex = kept;
  }
  return out + html.slice(kept);
}
