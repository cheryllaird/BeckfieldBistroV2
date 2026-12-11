# 0021. Read a recipe from up to 4 photos in one extraction request

- **Status:** Accepted
- **Date:** 2026-12-08
- **Deciders:** Cheryl Laird (PR reviewer)
- **PR:** [#287](https://github.com/cheryllaird/BeckfieldBistroV2/pull/287) (issue #277)

## Context

Photo import took one image, so recipes spread over two cookbook pages or several screenshots
couldn't be imported. `api/extract-recipe.ts` accepted a single `{ base64, mediaType }`. Vercel
refuses request bodies over 4.5 MB before the function runs, while the handler declared an
`8mb` `sizeLimit` that could never be reached. The function has 60 s (`vercel.json`), and the
handler's own budget is 50 s (`REQUEST_BUDGET_MS`, #275). ADR 0010: once Gemini declines content
for RECITATION, that content is never sent back to it in another form.

## Decision

- **API.** `POST /api/extract-recipe` accepts `images: { base64, mediaType }[]`, 1 to 4 pages in
  reading order, validated by `api/_utils/photoInput.ts`: wrong count, a `mediaType` outside
  JPEG/PNG/GIF/WebP, or data that isn't base64 is a 400. The legacy single `{ base64 }` body still
  works for older app versions. `sizeLimit` is `4mb`.
- **One recipe, one vision call.** All pages go to Gemini in one call, with a note that they are
  consecutive pages. On fallback, each page is OCRed in order and the texts are joined; the rest
  of the ladder is unchanged (one `ocrGemini` call on the joined text, or the local parser).
- **RECITATION covers the whole set.** A RECITATION on vision sends the joined OCR text to the
  local parser only, so a multi-page request still makes exactly one Gemini call in that case.
- **No partial recipes.** A page after the first only starts OCR with enough time left
  (`OCR_LATER_PAGE_MIN_MS`, 6 s since 2026-12-11; originally `MIN_REMAINING_MS`, 15 s),
  and each page must finish within the rest of the request budget. Otherwise, or if any page's
  OCR fails, the request fails ("too many pages to read in time",
  reason `ocr-too-many-pages`) rather than returning a recipe with pages missing.
- **Bounded decoding.** With up to 4 pages per request, OCR preprocessing refuses any image over
  40 MP (sharp's `limitInputPixels`; its default is ~268 MP) before decoding it.
- **Client.** `src/lib/recipeExtraction.ts` caps a set at 4 pages ("Up to 4 pages"). One page is
  uploaded at 2048px q0.9 as before; several at 1600px q0.8 each. Over 3.8 MB the set is
  re-compressed once (1280px q0.7), then refused with "Too much to send at once; remove a page",
  which a 413 also shows. Page 1 is the cover and the kept original; pages 2–4 are kept as described in [ADR 0026](0026-keep-every-photo-page.md).

## Consequences

- Up to 4 images per request multiplies Gemini input tokens (billed to the user's key) and OCR
  time. A cold OCR worker plus 4 pages may not fit the budget; users then get a clear error and
  can try fewer pages.
- Multi-page uploads are smaller per page than single ones, which may cost some OCR accuracy.
  Revisit the sizes with the OCR eval (`npm run eval:ocr`) if `ocr+*` results on multi-page
  imports look worse.
- The quality gate runs on the joined text, so a weak page can pass on the strength of the others.

## Alternatives considered

- **Stitch the pages into one tall image on the client:** no API change, but the image gets
  downscaled (losing OCR accuracy), column reflow can't tell pages apart, and Gemini's image
  resolution caps would shrink each page further.
- **One request per page, merged on the client:** several Gemini calls per recipe, a RECITATION
  on one page would leave the rest to be sent anyway, and merging partial recipes is fragile.
- **More than 4 pages:** doesn't fit the 4.5 MB body or the 60 s limit at a readable resolution.
