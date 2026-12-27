import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirestore } from 'firebase-admin/firestore';
import sharp from 'sharp';
import { initFirebaseAdmin } from './_utils/auth.js';
import { createLogger, hashUid } from './_utils/log.js';
import { callerIp, isPublicToken, PUBLIC_GET_LIMIT, PUBLIC_GET_WINDOW_MS } from './_utils/publicRecipeRules.js';
import { loadPublicRecipe } from './_utils/publicRecipeStore.js';
import { createRateLimiter } from './_utils/trackRules.js';

// GET /api/public-recipe-image?token=<t>: an uploaded cover as a real image, for
// a public link's preview card (#203, ADR 0028). No sign-in. It serves only the
// cover the link itself shows, so never a photo of the original page. Every
// other case is the same 404.

const allow = createRateLimiter(PUBLIC_GET_LIMIT, PUBLIC_GET_WINDOW_MS);
const NOT_FOUND = { error: 'Not found' };

// The usual preview card shape. Re-encoding also keeps it well under the few
// hundred KB some chat apps accept, and means only a real image is ever served.
const WIDTH = 1200;
const HEIGHT = 630;
const MAX_INPUT_PIXELS = 40_000_000;

// sharp goes by an image's bytes, not the type its data URL claims, and a small
// SVG can take minutes to draw. Allow only the photo formats a cover can be.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp', 'VipsForeignLoadNsgif'],
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const log = createLogger(req, 'public-recipe-image');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Method not allowed' });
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
    initFirebaseAdmin();
    const recipe = await loadPublicRecipe(getFirestore(), token);
    if (!recipe?.coverImage?.startsWith('data:')) return res.status(404).json(NOT_FOUND);
    const bytes = Buffer.from(recipe.coverImage.slice(recipe.coverImage.indexOf(',') + 1), 'base64');
    const jpeg = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(WIDTH, HEIGHT, { fit: 'cover' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 78 })
      .toBuffer();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    return res.status(200).send(jpeg);
  } catch (err) {
    log.error('GET failed', err);
    return res.status(404).json(NOT_FOUND);
  }
}
