import { describe, expect, it } from 'vitest';
import { buildPageIngredientSections, sectionsFromPageHeadings } from './ingredientHeadings';

const LINES = ['500g pork shoulder', '1 lime', '1 onion, sliced', '½ tsp paprika', '4 tbsp olive oil'];

const grouped = (html: string, lines = LINES) =>
  sectionsFromPageHeadings(html, lines)?.map((s) => [s.title, s.ingredients.map((i) => i.originalText)]) ?? null;

const PAGE = `<html><head><title>1 lime</title></head><body>
  <h1>Pork</h1><h4>Ingredients</h4><div>
  <ul><li>500g pork shoulder</li> <li>1 lime</li></ul>
  <h5>For the sauce</h5><ul><li>1 onion, sliced </li><li>&frac12; tsp paprika</li></ul>
  <h5>Salsa verde:</h5><ul><li>4 tbsp <a href="/oil">olive oil</a></li></ul></div>
  <h4>Method</h4><ol><li>Cook it.</li></ol></body></html>`;

describe('sectionsFromPageHeadings', () => {
  it('puts the headings shown on the page over the JSON-LD ingredients', () => {
    expect(grouped(PAGE)).toEqual([
      ['', ['500g pork shoulder', '1 lime']],
      ['For the sauce', ['1 onion, sliced', '½ tsp paprika']],
      ['Salsa verde', ['4 tbsp olive oil']],
    ]);
  });

  it('titles the first group when its heading matches the later ones', () => {
    const html = PAGE.replace('<ul><li>500g', '<h5>Pork</h5><ul><li>500g');
    expect(grouped(html)?.[0][0]).toBe('Pork');
  });

  it('reads ingredients split over elements and headings that are not h1-h6', () => {
    const html =
      '<div><div>500g</div><div>pork shoulder</div></div><p>1 lime</p><p><strong>For the sauce</strong></p>' +
      '<p>1 onion, sliced</p><!-- <p>ad</p> --><p>&#189; tsp paprika</p><script>"<p>x</p>"</script><p>4 tbsp olive oil</p>';
    expect(grouped(html)?.map(([title]) => title)).toEqual(['', 'For the sauce']);
  });

  it('skips an earlier mention of the first ingredient', () => {
    expect(grouped(PAGE.replace('<h1>', '<p>500g pork shoulder</p><p>Buy it.</p><h1>'))).toHaveLength(3);
  });

  it('matches accented text written as entities', () => {
    const html = '<li>1 jalape&ntilde;o</li><li>1 lime</li><h3>Pur&eacute;e</h3><li>1 onion</li>';
    expect(grouped(html, ['1 jalapeño', '1 lime', '1 onion'])?.[1][0]).toBe('Purée');
  });

  it.each([
    ['a missing ingredient', PAGE.replace('<li>1 lime</li>', '')],
    ['other text in the list', PAGE.replace('<li>1 lime</li>', '<li>Advert</li><li>1 lime</li>')],
    ['no headings', PAGE.replace(/<h5>.*?<\/h5>/g, '')],
    ['a truncated page', PAGE.slice(0, PAGE.indexOf('4 tbsp'))],
    ['an empty page', ''],
  ])('returns null for %s', (_name, html) => {
    expect(grouped(html)).toBeNull();
  });

  it('stays fast on a page built to be slow', () => {
    const started = Date.now();
    expect(grouped('<p>1</p>'.repeat(100_000), Array(200).fill('1'.repeat(500)))).toBeNull();
    expect(grouped('<'.repeat(1_000_000) + '>')).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe('sectionsFromPageHeadings limits', () => {
  // Normalising a long run of combining marks takes quadratic time
  const marks = 'a' + '\u0301'.repeat(80_000) + '\u0323'.repeat(80_000);

  it('does not normalise unbounded text from the page or the JSON-LD', () => {
    const started = Date.now();
    expect(grouped(`<p>${marks}</p>${PAGE}`)).toHaveLength(3);
    expect(grouped(PAGE, [marks, ...LINES])).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('leaves unknown entities alone, including names on Object.prototype', () => {
    const html = '<li>1 egg</li><h3>&toString; &eACUTE;</h3><li>2 figs</li>';
    expect(grouped(html, ['1 egg', '2 figs'])?.[1][0]).toBe('&toString; &eACUTE;');
  });

  it('stays flat rather than return more sections than sharing accepts', () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => `<h3>Part ${i}</h3><p>${i} figs</p>`).join('');
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `${i} figs`);
    expect(grouped(page(50), lines(50))).toHaveLength(50);
    expect(grouped(page(51), lines(51))).toBeNull();
  });
});

describe('buildPageIngredientSections', () => {
  it('keeps headings the JSON-LD already carries', () => {
    const sections = buildPageIngredientSections(PAGE, ['500g pork shoulder', 'For the dip:', '1 lime']);
    expect(sections.map((s) => s.title)).toEqual(['', 'For the dip']);
  });

  it('does not throw when a site publishes a string instead of a list', () => {
    expect(() => buildPageIngredientSections(PAGE, '1 lime' as unknown as string[])).not.toThrow();
  });

  it('falls back to one flat list', () => {
    const sections = buildPageIngredientSections('<p>Nothing here</p>', LINES);
    expect(sections).toHaveLength(1);
    expect(sections[0].ingredients).toHaveLength(5);
  });
});
