// Recovers ingredient sub-headings ("For the sauce") for the URL JSON-LD path.
// schema.org's `recipeIngredient` is a flat list, so many sites drop their
// headings from it and show them only in the page itself.
//
// The JSON-LD lines stay the source of the ingredients. The page only says where
// the headings go, and only when its own list matches the JSON-LD exactly and in
// order; on any mismatch the caller keeps the flat list.

import {
  buildIngredientSections,
  looksLikeSectionHeader,
  parseIngredientLine,
  type IngredientSection,
} from './recipeParsers.js';

interface Block {
  text: string;
  /** 'h1'…'h6' when the text sits in a heading element, else ''. */
  heading: string;
}

const HIDDEN_TAGS = new Set(['head', 'script', 'style', 'noscript', 'template', 'svg']);
// Everything else ends a block. Treating an inline tag as a block is harmless:
// an ingredient may span several blocks (see matchFrom).
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'em', 'font', 'i', 'label', 'mark', 'nobr', 'small', 'span', 'strong', 'sub', 'sup', 'u',
]);

const MAX_TITLE_LENGTH = 80;
// Bounds on the matching, so a crafted page can't make it expensive.
const MAX_INGREDIENTS = 200;
// Unicode normalisation is quadratic on long runs of combining marks, so text is
// always cut to about this length before it.
const MAX_LINE_LENGTH = 500;
// Sharing rejects recipes with more sections than this (shareRules.ts).
const MAX_SECTIONS = 50;
const MAX_ATTEMPTS = 50;

const NAMED_ENTITIES = new Map(Object.entries({
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', deg: '°', frac12: '½', frac14: '¼', frac34: '¾',
}));
const ACCENTS = new Map(Object.entries({
  grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327',
}));

// Also collapses whitespace and cuts the text to just over MAX_LINE_LENGTH.
function decodeText(text: string): string {
  return text
    .replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z]{2,8}\d{0,2}));/gi, (whole, hex, dec, name) => {
      if (name) {
        const accented = /^([a-zA-Z])(grave|acute|circ|tilde|uml|cedil)$/.exec(name);
        return NAMED_ENTITIES.get(name) ?? (accented ? accented[1] + ACCENTS.get(accented[2]) : whole);
      }
      const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LINE_LENGTH + 1)
    .normalize('NFC');
}

// Letters and digits only, so spacing, punctuation and accents can differ
// between the page and its JSON-LD.
function matchKey(text: string): string {
  return decodeText(text.replace(/<[^<>]*>/g, ' '))
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

// The page's visible text, one entry per block-level element, in order.
function visibleBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let text = '';
  let heading = '';
  const flush = () => {
    const clean = decodeText(text);
    if (clean) blocks.push({ text: clean, heading });
    text = '';
  };

  let pos = 0;
  while (pos < html.length) {
    const open = html.indexOf('<', pos);
    if (open === -1) break;
    text += html.slice(pos, open);
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end === -1) break;
      pos = end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-z][a-z\d]*)/i.exec(html.slice(open, open + 20));
    if (!tag) {
      text += '<';
      pos = open + 1;
      continue;
    }
    const close = html.indexOf('>', open);
    if (close === -1) break;
    pos = close + 1;
    const closing = tag[1] === '/';
    const name = tag[2].toLowerCase();
    if (INLINE_TAGS.has(name)) continue;
    flush();
    if (/^h[1-6]$/.test(name)) heading = closing ? '' : name;
    if (!closing && HIDDEN_TAGS.has(name)) {
      const endTag = new RegExp(`</${name}\\b`, 'gi');
      endTag.lastIndex = pos;
      const end = endTag.exec(html);
      if (!end) break;
      pos = end.index;
    }
  }
  flush();
  return blocks;
}

const cleanTitle = (text: string) => text.replace(/[\s/:]+$/, '');

function isHeading(block: Block): boolean {
  return block.text.length <= MAX_TITLE_LENGTH && (block.heading !== '' || looksLikeSectionHeader(block.text));
}

// Walks the page's blocks from `start`, expecting every ingredient in order with
// nothing but headings between them. Returns the headings by the index of the
// ingredient they precede, or null when the page doesn't match.
function matchFrom(blocks: Block[], blockKeys: string[], start: number, keys: string[]): Map<number, Block> | null {
  const headings = new Map<number, Block>();
  let index = 0;
  let rest = keys[0];
  for (let i = start; i < blocks.length; i++) {
    const key = blockKeys[i];
    if (key === '') continue;
    if (rest.startsWith(key)) {
      // An ingredient can be split over elements (amount, unit, name)
      rest = rest.slice(key.length);
      if (rest === '') {
        index++;
        if (index === keys.length) return headings;
        rest = keys[index];
      }
    } else if (rest === keys[index] && isHeading(blocks[i])) {
      headings.set(index, blocks[i]);
    } else {
      return null;
    }
  }
  return null;
}

// The heading above the first ingredient is usually the list's own
// ("Ingredients"), so it needs to look like the headings further down.
function firstTitle(previous: Block | undefined, headings: Map<number, Block>): string {
  if (!previous || !isHeading(previous) || /^ingredients\b/i.test(previous.text)) return '';
  const sameLevel = previous.heading !== '' && [...headings.values()].some((h) => h.heading === previous.heading);
  return sameLevel || looksLikeSectionHeader(previous.text) ? cleanTitle(previous.text) : '';
}

/**
 * Groups JSON-LD ingredient lines under the headings the page shows, or returns
 * null when the page has none or its list doesn't match.
 */
export function sectionsFromPageHeadings(html: string, lines: string[]): IngredientSection[] | null {
  if (lines.length > MAX_INGREDIENTS || lines.some((line) => line.length > MAX_LINE_LENGTH)) return null;
  const kept = lines.map((line) => ({ line, key: matchKey(line) })).filter(({ key }) => key !== '');
  if (kept.length < 2) return null;
  const keys = kept.map(({ key }) => key);

  const blocks = visibleBlocks(html);
  const blockKeys = blocks.map((block) => matchKey(block.text));
  let attempts = 0;
  for (let start = 0; start < blocks.length && attempts < MAX_ATTEMPTS; start++) {
    if (blockKeys[start] === '' || !keys[0].startsWith(blockKeys[start])) continue;
    attempts++;
    const headings = matchFrom(blocks, blockKeys, start, keys);
    if (!headings || headings.size === 0 || headings.size >= MAX_SECTIONS) continue;

    const sections: IngredientSection[] = [{ title: firstTitle(blocks[start - 1], headings), ingredients: [] }];
    kept.forEach(({ line }, index) => {
      const heading = headings.get(index);
      if (heading) sections.push({ title: cleanTitle(heading.text), ingredients: [] });
      sections[sections.length - 1].ingredients.push(parseIngredientLine(line));
    });
    return sections;
  }
  return null;
}

/** Sections for a JSON-LD ingredient list: its own headings first, else the page's. */
export function buildPageIngredientSections(html: string, lines: string[]): IngredientSection[] {
  const own = buildIngredientSections(lines);
  // Sites sometimes publish a single string here despite the declared type
  if (!Array.isArray(lines) || own.length > 1 || own[0].title !== '') return own;
  return sectionsFromPageHeadings(html, lines) ?? own;
}
