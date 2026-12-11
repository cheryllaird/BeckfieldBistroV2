/**
 * saveRecipe's rejection when the Firestore SDK has crashed and refused the
 * write outright (ADR 0027). `kept` says whether the recipe is in the device
 * outbox (src/lib/unsentWrites.ts), to be sent after the recovery reload or the
 * next launch; `withoutPhotos` that only its text fitted there.
 *
 * Its own module so pages can recognise it without importing lib/firestore.
 */
export class RecipeSaveRefusedError extends Error {
  readonly kept: boolean;
  readonly withoutPhotos: boolean;

  constructor(kept: boolean, withoutPhotos = false) {
    super('SAVE_REFUSED');
    this.name = 'RecipeSaveRefusedError';
    this.kept = kept;
    this.withoutPhotos = withoutPhotos;
  }
}
