// Shared non-AI recipe parsers used by /api/extract-recipe: ingredient-line,
// section and step helpers for the URL JSON-LD structuring, also used by the
// OCR-text fallback in recipeTextParser.ts.

import { stripTags } from './htmlScan.js';

export interface Ingredient {
  name: string;
  quantity: number;
  unit: string;
  originalText: string;
}

export interface IngredientSection {
  title: string;
  ingredients: Ingredient[];
}

export function parseIsoDuration(iso: string | undefined): string {
  if (!iso) return '';
  // At most 9 digits: an open-ended \d+ is quadratic on a long run of digits
  const h = iso.match(/(\d{1,9})H/i);
  const m = iso.match(/(\d{1,9})M/i);
  const hours = h ? parseInt(h[1], 10) : 0;
  const mins = m ? parseInt(m[1], 10) : 0;
  if (hours && mins) return `${hours}h ${mins}m`;
  if (hours) return `${hours}h`;
  if (mins) return `${mins} mins`;
  return '';
}

const UNICODE_FRACTIONS: Record<string, number> = {
  '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 0.333, '⅔': 0.667, '⅛': 0.125,
};

export function parseIngredientLine(line: string): Ingredient {
  const trimmed = line.trim();

  // An amount: a number, decimal or fraction with an optional trailing unicode
  // fraction ("1½", "1 ½"), or a unicode fraction on its own ("½")
  const qtyRe = /^(\d+(?:[.,]\d+)?(?:\s*[/⁄]\s*\d+)?(?:\s*[¼½¾⅓⅔⅛])?|[¼½¾⅓⅔⅛])/;
  const qtyMatch = trimmed.match(qtyRe);
  const quantityStr = qtyMatch?.[1]?.trim() ?? '';
  const remainder = trimmed.slice(quantityStr.length).trim();

  const unitWords = [
    'cup','cups','tbsp','tablespoon','tablespoons','tsp','teaspoon','teaspoons',
    'oz','ounce','ounces','lb','pound','pounds','g','gram','grams','kg','kilogram',
    'ml','milliliter','millilitre','l','liter','litre','liters','litres',
    'clove','cloves','slice','slices','piece','pieces','bunch','handful',
    'pinch','dash','can','cans','package','packages','pkg','sprig','sprigs',
    'stalk','stalks','head','heads',
  ];
  const unitRe = new RegExp(`^(${unitWords.join('|')})\\b`, 'i');
  const unitMatch = remainder.match(unitRe);
  const unit = unitMatch?.[1]?.toLowerCase() ?? '';
  // Strip separators and a literal "of " ("2 cups of flour") — as two steps,
  // because a character class like [\s,of] would eat the o of "olive oil"
  const name = remainder.slice(unit.length).replace(/^[\s,]+/, '').replace(/^of\s+/i, '').trim();

  // The unicode fraction is added to the whole-number part, not spliced into
  // its text — replacing "½" with "0.5" in "1½" gave "10.5"
  let quantity = 0;
  if (quantityStr) {
    const fractionChar = quantityStr.match(/[¼½¾⅓⅔⅛]/)?.[0];
    const fraction = fractionChar ? UNICODE_FRACTIONS[fractionChar] : 0;
    const whole = quantityStr.replace(/[¼½¾⅓⅔⅛]/, '').trim();
    let wholeValue = 0;
    if (/[/⁄]/.test(whole)) {
      const [num, den] = whole.split(/[/⁄]/).map((part) => parseFloat(part.trim()));
      wholeValue = den ? num / den : 0;
    } else if (whole) {
      wholeValue = parseFloat(whole.replace(',', '.')) || 0;
    }
    quantity = wholeValue + fraction;
  }

  return { name: name || trimmed, quantity, unit, originalText: trimmed };
}

// JSON-LD step text sometimes carries HTML (embedded <p>/<br>) or entities;
// strip them so a step reads as plain prose.
function cleanStepText(s: string): string {
  return stripTags(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// JSON-LD is written by the site, so a field can hold any type whatever
// schema.org says. Reads one that should be text: a string, a number, or the
// first of either in a list. Anything else is ''.
export function jsonLdText(value: unknown): string {
  const isText = (v: unknown) => typeof v === 'string' || typeof v === 'number';
  const found = Array.isArray(value) ? value.find(isText) : value;
  return isText(found) ? String(found).trim() : '';
}

// { name: 'flour', amount: '200g' } → '200g flour', so the amount isn't lost.
function ingredientObjectLine(item: unknown): unknown {
  if (!item || typeof item !== 'object') return item;
  const { text, name, amount, quantity, unit } = item as Record<string, unknown>;
  if (jsonLdText(text) || !jsonLdText(name)) return item;
  return [amount ?? quantity, unit, name].map(jsonLdText).filter(Boolean).join(' ');
}

// The ingredient lines, whatever shape `recipeIngredient` has: normally a list
// of strings (kept as they are), but also one string or a list of objects.
export function jsonLdIngredientLines(value: unknown): string[] {
  if (Array.isArray(value) && value.every((line) => typeof line === 'string')) return value;
  return flattenInstructions(Array.isArray(value) ? value.map(ingredientObjectLine) : value);
}

// Flattens a schema.org `recipeInstructions` value into an ordered list of step
// strings. schema.org permits it to be a single Text value, an array of strings,
// or nested HowToStep/HowToSection objects — and real sites use all three, so
// every shape is normalized here.
//
// Two shapes the previous version mishandled and that showed up as a "missing
// method" on some recipe pages:
//   1. A single Text string. Iterating it with `for..of` walked it character by
//      character; it is now wrapped so the whole method is split into steps on
//      its block separators (newlines, <p>/<br>/<li>) instead.
//   2. A grouping node (HowToSection / ItemList / untyped wrapper) whose
//      `@type` was absent or not exactly "HowToSection" — its nested
//      `itemListElement` is now recursed into regardless of `@type`.
export function flattenInstructions(instructions: unknown): string[] {
  const steps: string[] = [];
  collectSteps(instructions, steps, 0);
  return steps;
}

// Real methods nest two or three deep; the limit stops a crafted page recursing.
const MAX_STEP_DEPTH = 10;

// Adds to one shared list: copying each level's steps into the level above is
// quadratic on a deeply nested page.
function collectSteps(instructions: unknown, steps: string[], depth: number): void {
  if (depth > MAX_STEP_DEPTH) return;
  // A bare string must not be iterated as characters — wrap non-arrays.
  const list = Array.isArray(instructions) ? instructions : [instructions];
  for (const item of list) {
    if (typeof item === 'string') {
      // A single Text value can hold the whole method; split on block-level
      // separators, falling back to the whole string as one step.
      for (const part of item.split(/\r?\n|<\/?(?:p|br|li|div)\b[^<>]*>/i)) {
        const text = cleanStepText(part);
        if (text) steps.push(text);
      }
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      // Recurse into any grouping node that carries a nested step list,
      // whatever its @type (HowToSection, ItemList, or an untyped wrapper).
      const nested = obj.itemListElement ?? obj.steps ?? obj.recipeInstructions;
      if (Array.isArray(nested)) {
        collectSteps(nested, steps, depth + 1);
      } else {
        const text = obj.text ?? obj.name ?? obj.description;
        if (text && typeof text === 'object') {
          collectSteps(text, steps, depth + 1);
        } else if (text != null) {
          const cleaned = cleanStepText(String(text));
          if (cleaned) steps.push(cleaned);
        }
      }
    }
  }
}

// "For the dressing", "To serve", "To make the paste" — a heading announces the
// group that follows. The prefix must be followed by a word so a bare "For" or
// an ingredient opening with "Fortified…" cannot match.
const HEADER_PREFIX_RE = /^(?:for\s+(?:the\s+|a\s+)?\S|to\s+(?:make|serve|assemble|finish|garnish)\b)/i;
// A bare component name on its own line ("Dressing", "GARNISH"). Anchored at both
// ends: "Dressing" is a heading, "Dressing of choice" is an ingredient.
const HEADER_WORD_RE =
  /^(?:sauce|dressing|marinade|topping|toppings|garnish|glaze|filling|crust|batter|coating|salad|dip|base|paste|seasoning|assembly)$/i;

// Whether a line titles a group of ingredients rather than being one.
//
// A heading must show POSITIVE evidence of being one. The absence of a quantity
// is not evidence: unquantified ingredients are ordinary ("Thai chillies, to
// taste", "Salt", "Fresh cilantro for garnish"). An earlier rule here treated
// any line the quantity parser couldn't read as a heading, which turned every
// such ingredient into a section title and split the list at that point —
// hot-thai-kitchen.com's papaya salad broke at "Thai chillies, to taste".
export function looksLikeSectionHeader(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 60) return false;
  // If it starts with a digit or fraction character it's an ingredient amount
  if (/^[\d¼½¾⅓⅔⅛]/.test(trimmed)) return false;
  // Explicit trailing punctuation is the strongest signal — a colon, or the
  // slash some cookbook layouts use ("For the curry /")
  if (/[:/]\s*$/.test(trimmed)) return true;
  if (HEADER_PREFIX_RE.test(trimmed)) return true;
  // Case-insensitive, so all-caps headings ("DRESSING") are covered too
  if (HEADER_WORD_RE.test(trimmed)) return true;
  return false;
}

export function buildIngredientSections(lines: string[]): IngredientSection[] {
  const sections: IngredientSection[] = [];
  let current: IngredientSection = { title: '', ingredients: [] };

  for (const line of lines) {
    if (looksLikeSectionHeader(line)) {
      if (current.ingredients.length > 0) sections.push(current);
      current = { title: line.trim().replace(/[\s/:]+$/, ''), ingredients: [] };
    } else {
      current.ingredients.push(parseIngredientLine(line));
    }
  }
  if (current.ingredients.length > 0 || sections.length === 0) sections.push(current);
  return sections;
}
