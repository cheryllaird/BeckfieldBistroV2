import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getFirestore } from 'firebase-admin/firestore';
import { initFirebaseAdmin } from './_utils/auth.js';
import { originOf, withPreview } from './_utils/linkPreview.js';
import { createLogger, hashUid } from './_utils/log.js';
import { callerIp, isPublicToken, PUBLIC_GET_LIMIT, PUBLIC_GET_WINDOW_MS } from './_utils/publicRecipeRules.js';
import { loadPublicRecipe } from './_utils/publicRecipeStore.js';
import { createRateLimiter } from './_utils/trackRules.js';

// GET /r/<token> (rewritten here by vercel.json): the app's own index.html, with
// a preview card for the recipe when the link works (#203, ADR 0028). No sign-in.
//
// Whatever goes wrong with the recipe, the page is still served, plain: the app
// starts on it and shows the recipe or the reason itself. An unknown or stopped
// link gets that same plain page.

const allow = createRateLimiter(PUBLIC_GET_LIMIT, PUBLIC_GET_WINDOW_MS);

// Vite's build output, bundled with this function by `includeFiles` in vercel.json.
let indexHtml: Promise<string> | undefined;
const readIndex = () => (indexHtml ??= readFile(join(process.cwd(), 'dist', 'index.html'), 'utf8'));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const log = createLogger(req, 'public-recipe-page');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Method not allowed' });

  let html: string;
  try {
    html = await readIndex();
  } catch (err) {
    indexHtml = undefined;
    log.error('index.html missing', err);
    return res.status(500).send('Something went wrong. Try again later.');
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  // Shared for a minute, so a stopped link's preview is gone within about that.
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');

  const token = req.query.token;
  const origin = originOf(req.headers.host);
  if (!isPublicToken(token) || !origin) return res.status(200).send(html);
  log.redact(token);

  const ip = callerIp(req.headers['x-forwarded-for']);
  if (!allow(hashUid(ip, 'public-recipe') ?? ip)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(html);
  }
  try {
    initFirebaseAdmin();
    const recipe = await loadPublicRecipe(getFirestore(), token);
    return res.status(200).send(recipe ? withPreview(html, recipe, token, origin) : html);
  } catch (err) {
    log.error('preview failed', err);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(html);
  }
}
