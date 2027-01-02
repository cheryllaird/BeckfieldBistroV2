import { describe, expect, it } from 'vitest';
import { bodySize, MAX_MESSAGE, MAX_STACK, parseClientError } from './clientErrorRules';

describe('parseClientError', () => {
  it('accepts a full report', () => {
    const body = { message: 'TypeError: x', stack: 'at a', context: 'store.switchScope', tag: 'firestore-sdk-crash' };
    expect(parseClientError(body)).toEqual(body);
  });

  it('accepts a report without stack or tag', () => {
    expect(parseClientError({ message: 'boom', context: 'render' })).toEqual({ message: 'boom', context: 'render' });
  });

  it.each([true, false])('accepts pageUnloading: %s', (pageUnloading) => {
    const body = { message: 'boom', context: 'window.error', tag: 'firestore-sdk-crash', pageUnloading };
    expect(parseClientError(body)).toEqual(body);
  });

  it.each([
    ['null', null],
    ['an array', [{ message: 'a', context: 'render' }]],
    ['a string', 'boom'],
    ['an unknown key', { message: 'a', context: 'render', recipe: 'stew' }],
    ['no message', { context: 'render' }],
    ['an empty message', { message: '', context: 'render' }],
    ['a long message', { message: 'x'.repeat(MAX_MESSAGE + 1), context: 'render' }],
    ['a long stack', { message: 'a', context: 'render', stack: 'x'.repeat(MAX_STACK + 1) }],
    ['a non-string stack', { message: 'a', context: 'render', stack: 3 }],
    ['a context that is free text', { message: 'a', context: 'my recipe for stew' }],
    ['a missing context', { message: 'a' }],
    ['a pageUnloading that is not a boolean', { message: 'a', context: 'render', pageUnloading: 'true' }],
    ['a tag that is free text', { message: 'a', context: 'render', tag: 'has spaces' }],
  ])('rejects %s', (_label, body) => {
    expect(parseClientError(body)).toBeNull();
  });
});

describe('bodySize', () => {
  it('counts bytes, not characters', () => {
    expect(bodySize({ m: 'é' })).toBe(Buffer.byteLength('{"m":"é"}'));
  });
});
