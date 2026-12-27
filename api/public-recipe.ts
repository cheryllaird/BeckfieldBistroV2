import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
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
  publicView,
  type PublicRecipeDoc,
} from './_utils/publicRecipeRules.js';
import { createLogger, hashUid } from './_utils/log.js';

// Public recipe links (ADR 0028).
//
//   GET    /api/public-recipe?token=<t>               no sign-in: the recipe as it is now, or 404
//   POST   /api/public-recipe { bistroId, recipeId, create }
//                                                     a member gets the recipe's link, or null;
//                                                     `create: true` makes one if there is none
//   DELETE /api/public-recipe?bistroId=<b>&recipeId=<r>  any member stops sharing it
//
// GET is the app's only handler that serves data without a signed-in user. It
// answers an unknown, revoked or orphaned token with the same 404, and drops a
// link whose recipe has since been deleted, so a link never outlives its recipe
// even when the delete happened offline. A link holds no recipe content, only
// where the recipe is: what is served is always rebuilt from an allow-list.

const allow = createRateLimiter(PUBLIC_GET_LIMIT, PUBLIC_GET_WINDOW_MS);
const NOT_FOUND = { error: 'Not found' };

const links = (db: Firestore) => db.collection('publicRecipes');
const recipeRef = (db: Firestore, bistroId: string, recipeId: string) =>
  db.collection('bistros').doc(bistroId).collection('recipes').doc(recipeId);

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
  try {
    // Every other handler gets this from getUser, which a signed-out GET never calls.
    initFirebaseAdmin();
    const db = getFirestore();
    const ref = links(db).doc(token);
    const link = await ref.get();
    if (!link.exists) return res.status(404).json(NOT_FOUND);
    const { bistroId, recipeId } = link.data() as PublicRecipeDoc;
    const stored = isDocId(bistroId) && isDocId(recipeId) ? await recipeRef(db, bistroId, recipeId).get() : null;
    if (!stored?.exists) {
      await ref.delete();
      log.info('dropped orphaned link');
      return res.status(404).json(NOT_FOUND);
    }
    const recipe = publicView(stored.data());
    return recipe ? res.status(200).json({ recipe }) : res.status(404).json(NOT_FOUND);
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

    const existing = await links(db).where('bistroId', '==', bistroId).where('recipeId', '==', recipeId).select().get();

    if (req.method === 'DELETE') {
      await Promise.all(existing.docs.map((d) => d.ref.delete()));
      return res.status(200).json({ ok: true });
    }

    // Looking up a link must never publish the recipe.
    if (!existing.empty) return res.status(200).json({ token: existing.docs[0].id });
    if (params.create !== true) return res.status(200).json({ token: null });

    const recipe = await recipeRef(db, bistroId, recipeId).get();
    if (!recipe.exists) {
      return res.status(404).json({ error: "This recipe hasn't synced yet. Try again in a moment." });
    }
    buildPublicRecipe(recipe.data()); // throws Invalid on a recipe the link couldn't show

    const now = new Date();
    const mine = await links(db).where('fromUid', '==', user.uid).select('createdAt').get();
    const overQuota = checkShareQuota(mine.docs.map((d) => String(d.data().createdAt ?? '')), now);
    if (overQuota) return res.status(overQuota.status).json({ error: overQuota.error });

    const doc: PublicRecipeDoc = {
      fromUid: user.uid,
      bistroId,
      recipeId,
      createdAt: now.toISOString(),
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
