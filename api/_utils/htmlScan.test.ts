import { describe, expect, it } from 'vitest';
import { dropHidden, jsonLdNodes, metaContent, stripTags } from './htmlScan';
import { flattenInstructions, parseIsoDuration } from './recipeParsers';

const ld = (json: string) => `<script id="x" type="application/ld+json">${json}</script>`;

describe('jsonLdNodes', () => {
  it('reads single nodes, arrays and @graph, skipping malformed blocks and other scripts', () => {
    const html =
      `<SCRIPT>var a = "<b>";</SCRIPT>${ld('{"n":1}')}${ld('{oops')}${ld('null')}` +
      `${ld('[{"n":2},null,"x"]')}${ld('{"@graph":[{"n":3}]}')}<script type="application/ld+json">{"n":4}`;
    expect(jsonLdNodes(html)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
  });
});

describe('metaContent', () => {
  it.each([
    '<meta property="og:image" content="a.jpg">',
    "<META content='a.jpg' data-x='1' property='og:image' />",
    '<meta name="description" content="b"><meta property="og:image"><meta name="og:image" content="a.jpg">',
  ])('reads %s', (html) => {
    expect(metaContent(html, 'og:image')).toBe('a.jpg');
  });

  it('does not take the content of another tag', () => {
    expect(metaContent('<meta property="og:image"><meta name="x" content="b">', 'og:image')).toBe('');
  });
});

describe('dropHidden and stripTags', () => {
  it('leaves only the visible text', () => {
    const html = '<head><title>T</title></head><header>Top</header><style>p{}</style><p>Soup</p><SCRIPT>x</script>End';
    expect(stripTags(dropHidden(html)).replace(/\s+/g, ' ').trim()).toBe('Top Soup End');
  });

  it('keeps the text of an element that is never closed, and a stray "<"', () => {
    expect(stripTags(dropHidden('<noscript>Soup <b>is</b> < 5'))).toBe(' Soup  is  < 5');
  });
});

describe('pages built to be slow', () => {
  // Open-ended regexes take time that grows with the square of the size here
  const SIZE = 2_000_000;
  const fill = (text: string) => text.repeat(SIZE / text.length);

  it.each([
    ['unclosed script tags', () => jsonLdNodes(fill('<script '))],
    ['unclosed JSON-LD', () => jsonLdNodes(fill('<script type="application/ld+json">'))],
    ['repeated type attributes', () => jsonLdNodes(`<script ${fill('type="application/ld+json" ')}`)],
    ['unclosed meta tags', () => metaContent(fill('<meta '), 'og:image')],
    ['repeated meta attributes', () => metaContent(`<meta ${fill('property="og:image" content="')}>`, 'og:image')],
    ['unclosed hidden elements', () => dropHidden(fill('<style><script><head>'))],
    ['unclosed tags', () => stripTags(fill('<a'))],
    ['unclosed tags in a step', () => flattenInstructions([fill('<p ')])],
    ['a duration of digits', () => parseIsoDuration(fill('1'))],
  ])('scans %s quickly', (_name, scan) => {
    const started = Date.now();
    scan();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
