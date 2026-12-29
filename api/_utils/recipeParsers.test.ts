import { describe, expect, it } from 'vitest';
import {
  buildIngredientSections,
  flattenInstructions,
  jsonLdIngredientLines,
  jsonLdText,
  looksLikeSectionHeader,
  parseIngredientLine,
  parseIsoDuration,
} from './recipeParsers';

describe('parseIsoDuration', () => {
  it.each([
    ['PT1H30M', '1h 30m'],
    ['PT2H', '2h'],
    ['PT45M', '45 mins'],
    ['pt20m', '20 mins'],
    ['PT0M', ''],
    ['', ''],
    [undefined, ''],
  ])('%j → %j', (iso, expected) => {
    expect(parseIsoDuration(iso)).toBe(expected);
  });
});

describe('parseIngredientLine', () => {
  it('splits quantity, unit and name', () => {
    expect(parseIngredientLine('200 g plain flour')).toEqual({
      name: 'plain flour',
      quantity: 200,
      unit: 'g',
      originalText: '200 g plain flour',
    });
  });

  it('keeps the descriptive notes in the name, as the recipe shows them', () => {
    expect(parseIngredientLine('3 spring onions, thin strips')).toMatchObject({ name: 'spring onions, thin strips', quantity: 3 });
    expect(parseIngredientLine('1 onion, finely chopped')).toMatchObject({ name: 'onion, finely chopped', quantity: 1 });
  });

  it('strips a literal "of" without eating the start of the name', () => {
    expect(parseIngredientLine('2 cups of flour')).toMatchObject({ name: 'flour', unit: 'cups', quantity: 2 });
    expect(parseIngredientLine('2 tbsp olive oil')).toMatchObject({ name: 'olive oil', unit: 'tbsp' });
  });

  it.each([
    ['1/2 tsp salt', 0.5],
    ['1,5 l stock', 1.5],
    ['0.25 kg butter', 0.25],
  ])('parses the quantity in %j as %d', (line, quantity) => {
    expect(parseIngredientLine(line).quantity).toBeCloseTo(quantity);
  });

  it.each([
    ['½ tsp salt', 0.5],
    ['1½ cups milk', 1.5],
    ['1 ½ cups milk', 1.5],
    ['2¾ cups', 2.75],
    ['⅛ tsp nutmeg', 0.125],
    ['1⁄2 tsp salt', 0.5],
  ])('adds a unicode fraction to any whole number in %j (→ %d)', (line, quantity) => {
    expect(parseIngredientLine(line).quantity).toBeCloseTo(quantity);
  });

  it('parses the unit and name after a bare unicode fraction', () => {
    expect(parseIngredientLine('½ tsp salt')).toMatchObject({ quantity: 0.5, unit: 'tsp', name: 'salt' });
    expect(parseIngredientLine('1 ½ cups milk')).toMatchObject({ unit: 'cups', name: 'milk' });
  });

  it('lowercases the unit', () => {
    expect(parseIngredientLine('3 Tbsp honey').unit).toBe('tbsp');
  });

  it('does not treat the start of a word as a unit', () => {
    expect(parseIngredientLine('2 garlic bulbs')).toMatchObject({ unit: '', name: 'garlic bulbs' });
  });

  it('handles lines with no quantity or unit', () => {
    expect(parseIngredientLine('Salt and pepper')).toEqual({
      name: 'Salt and pepper',
      quantity: 0,
      unit: '',
      originalText: 'Salt and pepper',
    });
  });
});

describe('flattenInstructions', () => {
  it('splits a single Text value into steps instead of iterating characters', () => {
    expect(flattenInstructions('Preheat the oven.\nMix everything.\n\nBake for 20 minutes.')).toEqual([
      'Preheat the oven.',
      'Mix everything.',
      'Bake for 20 minutes.',
    ]);
  });

  it('splits a single Text value on HTML block tags', () => {
    expect(flattenInstructions('<p>Chop.</p><p>Fry.</p>Serve.<br/>Enjoy.')).toEqual([
      'Chop.',
      'Fry.',
      'Serve.',
      'Enjoy.',
    ]);
  });

  it('reads an array of strings and HowToStep objects', () => {
    expect(
      flattenInstructions([
        'Boil water.',
        { '@type': 'HowToStep', text: 'Add pasta.' },
        { '@type': 'HowToStep', name: 'Drain.' },
      ]),
    ).toEqual(['Boil water.', 'Add pasta.', 'Drain.']);
  });

  it('recurses into HowToSection groups', () => {
    expect(
      flattenInstructions([
        { '@type': 'HowToSection', name: 'Sauce', itemListElement: [{ text: 'Melt butter.' }, { text: 'Whisk in flour.' }] },
        { '@type': 'HowToSection', name: 'Assembly', itemListElement: [{ text: 'Layer.' }] },
      ]),
    ).toEqual(['Melt butter.', 'Whisk in flour.', 'Layer.']);
  });

  it('recurses into grouping nodes without a HowToSection @type', () => {
    expect(
      flattenInstructions([
        { itemListElement: [{ text: 'Untyped group step.' }] },
        { '@type': 'ItemList', itemListElement: ['ItemList step.'] },
        { steps: [{ text: 'Nested via steps.' }] },
      ]),
    ).toEqual(['Untyped group step.', 'ItemList step.', 'Nested via steps.']);
  });

  it('strips HTML tags and decodes entities in step text', () => {
    expect(flattenInstructions([{ text: 'Salt &amp; pepper,&nbsp;<b>to taste</b> &#39;n&#x27; serve' }])).toEqual([
      "Salt & pepper, to taste 'n' serve",
    ]);
  });

  it('drops empty and non-text entries', () => {
    expect(flattenInstructions(['', '  ', null, 42, { text: '' }, { foo: 'bar' }, 'Real step.'])).toEqual([
      'Real step.',
    ]);
  });

  it('returns nothing for missing instructions', () => {
    expect(flattenInstructions(undefined)).toEqual([]);
    expect(flattenInstructions(null)).toEqual([]);
  });
});

describe('JSON-LD fields of an unexpected type', () => {
  it.each([
    [' Soup ', 'Soup'],
    [30, '30'],
    [[null, 'PT30M', 'PT1H'], 'PT30M'],
    [[], ''],
    [{ toString: 1 }, ''],
    [null, ''],
    [undefined, ''],
  ])('reads %j as text', (value, expected) => {
    expect(jsonLdText(value)).toBe(expected);
  });

  it.each([
    [['1 onion', ' salt '], ['1 onion', ' salt ']],
    ['1 onion\n2 tbsp oil', ['1 onion', '2 tbsp oil']],
    [[{ name: '1 onion' }, null, 1, '2 tbsp oil'], ['1 onion', '2 tbsp oil']],
    [
      [{ name: 'flour', amount: '200g' }, { name: 'oil', quantity: 2, unit: 'tbsp' }, { text: '1 egg', name: 'egg' }],
      ['200g flour', '2 tbsp oil', '1 egg'],
    ],
    [{}, []],
    [undefined, []],
  ])('reads ingredients from %j', (value, expected) => {
    expect(jsonLdIngredientLines(value)).toEqual(expected);
  });

  it('reads step text given as a list, and skips text it cannot read', () => {
    expect(flattenInstructions([{ text: ['Chop.', 'Fry.'] }, { text: { toString: 1 } }, { text: 'Eat.' }])).toEqual([
      'Chop.',
      'Fry.',
      'Eat.',
    ]);
  });
});

describe('looksLikeSectionHeader', () => {
  it.each(['For the dressing', 'For a crumble topping', 'To serve', 'To make the paste', 'Sauce:', 'For the curry /', 'DRESSING', 'Garnish'])(
    '%j is a header',
    (line) => {
      expect(looksLikeSectionHeader(line)).toBe(true);
    },
  );

  it.each([
    '2 tbsp olive oil',
    '½ lemon',
    'Salt',
    'Thai chillies, to taste', // unquantified ingredients are not headings
    'Fresh cilantro for garnish',
    'Dressing of choice',
    'Fortified wine',
    'For',
    '',
    'x'.repeat(61),
  ])('%j is not a header', (line) => {
    expect(looksLikeSectionHeader(line)).toBe(false);
  });
});

describe('buildIngredientSections', () => {
  it('groups ingredients under the headers that precede them', () => {
    const sections = buildIngredientSections([
      '400 g chicken',
      '1 onion',
      'For the sauce:',
      '2 tbsp soy sauce',
      'Salt',
    ]);

    expect(sections.map((s) => [s.title, s.ingredients.map((i) => i.name)])).toEqual([
      ['', ['chicken', 'onion']],
      ['For the sauce', ['soy sauce', 'Salt']],
    ]);
  });

  it('does not split the list at an unquantified ingredient', () => {
    const sections = buildIngredientSections(['1 green papaya', 'Thai chillies, to taste', '2 tbsp fish sauce']);

    expect(sections).toHaveLength(1);
    expect(sections[0].ingredients).toHaveLength(3);
  });

  it('trims trailing slash and colon from titles', () => {
    expect(buildIngredientSections(['For the curry /', '1 tsp cumin'])[0].title).toBe('For the curry');
  });

  it('drops a header with nothing under it', () => {
    const sections = buildIngredientSections(['For the base:', 'For the topping:', '100 g sugar']);
    expect(sections.map((s) => s.title)).toEqual(['For the topping']);
  });

  it('always returns at least one section', () => {
    expect(buildIngredientSections([])).toEqual([{ title: '', ingredients: [] }]);
  });
});
