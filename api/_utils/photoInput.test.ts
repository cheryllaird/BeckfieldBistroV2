import { describe, expect, it } from 'vitest';
import { MAX_PAGES, PAGES_COUNT_ERROR, PAGE_DATA_ERROR, PAGE_TYPE_ERROR, parsePhotoInput } from './photoInput';

const page = (over: Record<string, unknown> = {}) => ({ base64: 'aGVsbG8=', mediaType: 'image/jpeg', ...over });

describe('parsePhotoInput', () => {
  it('accepts 1 to 4 pages and keeps their order', () => {
    const images = [page({ base64: 'QQ==' }), page({ base64: 'Qg==', mediaType: 'image/png' }), page({ base64: 'Qw==', mediaType: 'image/webp' })];
    expect(parsePhotoInput({ images })).toEqual({
      kind: 'photos',
      pages: [
        { base64: 'QQ==', mediaType: 'image/jpeg' },
        { base64: 'Qg==', mediaType: 'image/png' },
        { base64: 'Qw==', mediaType: 'image/webp' },
      ],
    });
    expect(parsePhotoInput({ images: Array.from({ length: MAX_PAGES }, () => page()) })).toMatchObject({ kind: 'photos' });
  });

  it.each([
    ['an empty array', []],
    ['more than 4 pages', Array.from({ length: MAX_PAGES + 1 }, () => page())],
    ['a non-array', page()],
    ['null', null],
  ])('refuses %s', (_, images) => {
    expect(parsePhotoInput({ images })).toEqual({ kind: 'invalid', error: PAGES_COUNT_ERROR });
  });

  it.each(['text/html', 'image/svg+xml', 'application/pdf', '', undefined, 42])('refuses mediaType %s', (mediaType) => {
    expect(parsePhotoInput({ images: [page(), page({ mediaType })] })).toEqual({ kind: 'invalid', error: PAGE_TYPE_ERROR });
  });

  it.each([
    ['an empty string', ''],
    ['a number', 12],
    ['non-base64 characters', 'not base64!'],
    ['a data URL', 'data:image/jpeg;base64,aGVsbG8='],
    ['bad padding length', 'aGVsbG8'],
  ])('refuses base64 that is %s', (_, base64) => {
    expect(parsePhotoInput({ images: [page({ base64 })] })).toEqual({ kind: 'invalid', error: PAGE_DATA_ERROR });
  });

  it('refuses a page that is not an object', () => {
    expect(parsePhotoInput({ images: ['aGVsbG8='] })).toEqual({ kind: 'invalid', error: PAGE_DATA_ERROR });
  });

  it('still reads the legacy single base64 body, defaulting unknown types to JPEG', () => {
    expect(parsePhotoInput({ base64: 'aGVsbG8=', mediaType: 'image/png' })).toEqual({
      kind: 'photos',
      pages: [{ base64: 'aGVsbG8=', mediaType: 'image/png' }],
    });
    expect(parsePhotoInput({ base64: 'aGVsbG8=' })).toEqual({ kind: 'photos', pages: [{ base64: 'aGVsbG8=', mediaType: 'image/jpeg' }] });
    expect(parsePhotoInput({ base64: 'aGVsbG8=', mediaType: 'text/html' })).toMatchObject({ pages: [{ mediaType: 'image/jpeg' }] });
  });

  it('refuses legacy data that is not base64', () => {
    expect(parsePhotoInput({ base64: '<script>' })).toEqual({ kind: 'invalid', error: PAGE_DATA_ERROR });
  });

  it('images wins over the legacy field, so the two cannot be mixed', () => {
    expect(parsePhotoInput({ images: [], base64: 'aGVsbG8=' })).toEqual({ kind: 'invalid', error: PAGES_COUNT_ERROR });
  });

  it('a body with no photo is none', () => {
    expect(parsePhotoInput({ url: 'https://x' })).toEqual({ kind: 'none' });
    expect(parsePhotoInput(undefined)).toEqual({ kind: 'none' });
  });
});
