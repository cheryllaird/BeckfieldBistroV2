import type { Firestore } from 'firebase-admin/firestore';
import { isDocId, isPublicToken, PUBLIC_SOURCE_FIELDS, publicView, type PublicRecipe, type PublicRecipeDoc } from './publicRecipeRules.js';

// Where public links live and the one way to read a recipe through one, shared
// by the signed-out handlers (ADR 0028): the recipe, its page and its image.

export const links = (db: Firestore) => db.collection('publicRecipes');
export const recipeRef = (db: Firestore, bistroId: string, recipeId: string) =>
  db.collection('bistros').doc(bistroId).collection('recipes').doc(recipeId);

/**
 * The recipe a link shows, as it is now, or null for a link that is malformed,
 * unknown, stopped, or whose recipe is gone. The last kind is deleted here, so a
 * link never outlives its recipe even when the delete happened offline.
 */
export async function loadPublicRecipe(db: Firestore, token: unknown): Promise<PublicRecipe | null> {
  if (!isPublicToken(token)) return null;
  const ref = links(db).doc(token);
  const link = await ref.get();
  if (!link.exists) return null;
  const { bistroId, recipeId } = link.data() as PublicRecipeDoc;
  // Only the fields needed, to leave out the large photo of the original page.
  const [stored] = isDocId(bistroId) && isDocId(recipeId)
    ? await db.getAll(recipeRef(db, bistroId, recipeId), { fieldMask: PUBLIC_SOURCE_FIELDS })
    : [];
  if (!stored?.exists) {
    await ref.delete();
    return null;
  }
  const recipe = publicView(stored.data());
  // An uploaded cover is about to be shown: make sure no page photo was kept with it.
  if (!recipe?.coverImage?.startsWith('data:') || stored.data()?.coverReplaced === true) return recipe;
  const [original] = await db.getAll(recipeRef(db, bistroId, recipeId), { fieldMask: ['originalImage'] });
  return publicView({ ...stored.data(), originalImage: original.data()?.originalImage });
}
