import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirestore, FieldPath, type Firestore } from 'firebase-admin/firestore';
import { getUser, initFirebaseAdmin } from './_utils/auth.js';
import { checkMember, type BistroDoc } from './_utils/bistroRules.js';
import { checkShareQuota, Invalid } from './_utils/shareRules.js';
import { createRateLimiter } from './_utils/trackRules.js';
import {
  PUBLIC_GET_LIMIT,
  PUBLIC_GET_WINDOW_MS,
  buildPublicRecipe,
  callerIp,
  isDocId,
  isPublicToken,
  newPublicToken,
  publicPageImage,
  publicPageNumber,
  publicView,
  type PublicRecipeDoc,
} from './_utils/publicRecipeRules.js';
import { createLogger, hashUid } from './_utils/log.js';

// Public recipe links (ADR 0028).
//
//   GET    /api/public-recipe?token=<t>               no sign-in: the frozen copy, or 404
//   GET    /api/public-recipe?token=<t>&page=<n>      no sign-in: photo page 2..N, or 404
//   POST   /api/public-recipe { bistroId, recipeId, create }
//                                                     a member gets the recipe's link, or null;
//                                                     `create: true` makes one if there is none, and
//                                                     brings its copy up to date with the recipe
//   DELETE /api/public-recipe?bistroId=<b>&recipeId=<r>  any member stops sharing it
//
// GET is the app's only handler that serves data without a signed-in user. It
// answers an unknown, revoked or orphaned token with the same 404, and drops a
// copy whose recipe has since been deleted, so a link never outlives its recipe
// even when the delete happened offline.

const allow = createRateLimiter(PUBLIC_GET_LIMIT, PUBLIC_GET_WINDOW_MS);
const NOT_FOUND = { error: 'Not found' };

const links = (db: Firestore) => db.collection('publicRecipes');
const recipeRef = (db: Firestore, bistroId: string, recipeId: string) =>
  db.collection('bistros').doc(bistroId).collection('recipes').doc(recipeId);

async function recipeExists(db: Firestore, bistroId: string, recipeId: string): Promise<boolean> {
  // select() with no fields: an existence check that doesn't read the recipe's photos.
  const snap = await db.collection('bistros').doc(bistroId).collection('recipes')
    .where(FieldPath.documentId(), '==', recipeId).select().limit(1).get();
  return !snap.empty;
}

async function getPublic(req: VercelRequest, res: VercelResponse, log: ReturnType<typeof createLogger>) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  const ip = callerIp(req.headers['x-forwarded-for']);
  if (!allow(hashUid(ip, 'public-recipe') ?? ip)) {
    return res.status(429).json({ error: 'Too many requests. Try again in a minute.' });
  }
  const token = req.query.token;
  if (!isPublicToken(token)) return res.status(404).json(NOT_FOUND);
  log.redact(token);
  const wantsPage = req.query.page !== undefined;
  try {
    // Every other handler gets this from getUser, which a signed-out GET never calls.
    initFirebaseAdmin();
    const db = getFirestore();
    const ref = links(db).doc(token);
    // A page request needs only where the recipe is, not the copy's photos.
    const [snap] = wantsPage
      ? await db.getAll(ref, { fieldMask: ['bistroId', 'recipeId', 'recipe.pageCount'] })
      : [await ref.get()];
    if (!snap.exists) return res.status(404).json(NOT_FOUND);
    const data = snap.data() as PublicRecipeDoc;
    if (!isDocId(data.bistroId) || !isDocId(data.recipeId) || !(await recipeExists(db, data.bistroId, data.recipeId))) {
      await ref.delete();
      log.info('dropped orphaned link');
      return res.status(404).json(NOT_FOUND);
    }
    if (!wantsPage) {
      const recipe = publicView(data);
      return recipe ? res.status(200).json({ recipe }) : res.status(404).json(NOT_FOUND);
    }

    // Later pages are read from the recipe rather than copied: they never change
    // after import, and go when the recipe does. Only pages the copy counts.
    const n = publicPageNumber(req.query.page, data.recipe?.pageCount);
    if (!n) return res.status(404).json(NOT_FOUND);
    const pageDoc = await recipeRef(db, data.bistroId, data.recipeId).collection('pages').doc(String(n)).get();
    const page = publicPageImage(pageDoc.data());
    return page ? res.status(200).json({ page }) : res.status(404).json(NOT_FOUND);
  } catch (err) {
    log.error('GET failed', err);
    return res.status(500).json({ error: "Couldn't load this recipe. Try again later." });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const log = createLogger(req, 'public-recipe');
  if (req.method === 'GET') return getPublic(req, res, log);
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  log.setUser(user.uid, user.email);
  // Publishing puts content on the app's own domain for anyone to see, so, as
  // with email shares, only a verified account may do it. Stopping stays open
  // to every member.
  if (req.method === 'POST' && !user.email) {
    return res.status(403).json({ error: 'Verify your email address before sharing recipes.' });
  }

  const params = (req.method === 'POST' ? req.body ?? {} : req.query) as Record<string, unknown>;
  const { bistroId, recipeId } = params;
  if (!isDocId(bistroId) || !isDocId(recipeId)) return res.status(400).json({ error: 'Missing recipe' });

  try {
    const db = getFirestore();
    const bistro = await db.collection('bistros').doc(bistroId).get();
    const notMember = checkMember(bistro.exists ? (bistro.data() as BistroDoc) : null, user.uid);
    if (notMember) return res.status(notMember.status).json({ error: notMember.error });

    // select(): the ids are enough, so the copies' photos aren't read.
    const existing = await links(db).where('bistroId', '==', bistroId).where('recipeId', '==', recipeId).select().get();

    if (req.method === 'DELETE') {
      await Promise.all(existing.docs.map((d) => d.ref.delete()));
      return res.status(200).json({ ok: true });
    }

    // Looking up a link must never publish the recipe, nor edits made since.
    if (params.create !== true) return res.status(200).json({ token: existing.docs[0]?.id ?? null });

    const recipe = await recipeRef(db, bistroId, recipeId).get();
    if (!recipe.exists) {
      return res.status(404).json({ error: "This recipe hasn't synced yet. Try again in a moment." });
    }

    const copy = buildPublicRecipe(recipe.data());

    // Sharing the same recipe again keeps its link and brings the copy up to date.
    if (!existing.empty) {
      await Promise.all(existing.docs.map((d) => d.ref.update({ recipe: copy })));
      return res.status(200).json({ token: existing.docs[0].id });
    }

    const now = new Date();
    const mine = await links(db).where('fromUid', '==', user.uid).select('createdAt').get();
    const overQuota = checkShareQuota(mine.docs.map((d) => String(d.data().createdAt ?? '')), now);
    if (overQuota) return res.status(overQuota.status).json({ error: overQuota.error });

    const doc: PublicRecipeDoc = {
      fromUid: user.uid,
      bistroId,
      recipeId,
      createdAt: now.toISOString(),
      recipe: copy,
    };
    const token = newPublicToken();
    await links(db).doc(token).create(doc);
    log.info('link created');
    return res.status(200).json({ token });
  } catch (err) {
    if (err instanceof Invalid) return res.status(400).json({ error: err.message });
    log.error(`${req.method} failed`, err);
    return res.status(500).json({ error: "That didn't go through. Try again." });
  }
}
