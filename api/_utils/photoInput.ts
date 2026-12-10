// Validates the photo part of an /api/extract-recipe request body (ADR 0021).
//
// Two shapes are accepted:
//   - `images: { base64, mediaType }[]` — 1 to MAX_PAGES consecutive pages of
//     one recipe, in reading order. Validated strictly: any bad entry is a 400.
//   - the legacy single `{ base64, mediaType? }` body from older app versions.
//     Its mediaType keeps the old lenient default (anything unsupported is read
//     as JPEG), but the data must still be base64.
//
// Pure and dependency-free so it is easy to test. It never logs or echoes the
// data it checks: error messages are fixed strings.

export const MAX_PAGES = 4;

const SUPPORTED_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type SupportedMediaType = typeof SUPPORTED_MEDIA_TYPES[number];

export interface PhotoPage {
  base64: string;
  mediaType: SupportedMediaType;
}

export type PhotoInput =
  | { kind: 'none' }
  | { kind: 'invalid'; error: string }
  | { kind: 'photos'; pages: PhotoPage[] };

// Standard base64 alphabet with optional padding. Linear-time: no nested
// quantifiers, so a large crafted body can't make it backtrack.
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const isSupportedMediaType = (v: unknown): v is SupportedMediaType =>
  typeof v === 'string' && (SUPPORTED_MEDIA_TYPES as readonly string[]).includes(v);

const isBase64 = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length % 4 === 0 && BASE64_RE.test(v);

export const PAGES_COUNT_ERROR = `Send between 1 and ${MAX_PAGES} photos.`;
export const PAGE_TYPE_ERROR = 'Each photo must be a JPEG, PNG, GIF or WebP image.';
export const PAGE_DATA_ERROR = 'A photo could not be read. Try taking it again.';

/**
 * Reads the photo input from a request body. `none` means the body has no
 * photo at all (it may be a URL request). `images`, when present, wins over
 * the legacy `base64` field, so a request can't mix the two.
 */
export function parsePhotoInput(body: unknown): PhotoInput {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;

  if (b.images !== undefined) {
    const images = b.images;
    if (!Array.isArray(images) || images.length < 1 || images.length > MAX_PAGES) {
      return { kind: 'invalid', error: PAGES_COUNT_ERROR };
    }
    const pages: PhotoPage[] = [];
    for (const item of images) {
      if (typeof item !== 'object' || item === null) return { kind: 'invalid', error: PAGE_DATA_ERROR };
      const { base64, mediaType } = item as Record<string, unknown>;
      if (!isSupportedMediaType(mediaType)) return { kind: 'invalid', error: PAGE_TYPE_ERROR };
      if (!isBase64(base64)) return { kind: 'invalid', error: PAGE_DATA_ERROR };
      pages.push({ base64, mediaType });
    }
    return { kind: 'photos', pages };
  }

  if (typeof b.base64 === 'string' && b.base64.length > 0) {
    if (!isBase64(b.base64)) return { kind: 'invalid', error: PAGE_DATA_ERROR };
    const mediaType = isSupportedMediaType(b.mediaType) ? b.mediaType : 'image/jpeg';
    return { kind: 'photos', pages: [{ base64: b.base64, mediaType }] };
  }

  return { kind: 'none' };
}
