import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getUser } from './_utils/auth.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { encryptSecret } from './_utils/crypto.js';
import { createLogger } from './_utils/log.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const log = createLogger(req, 'save-gemini-key');
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Missing authorization token' });
  }

  const user = await getUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  const { uid } = user;
  log.setUser(uid, user.email);

  const { apiKey } = req.body ?? {};
  const profileRef = getFirestore().collection('users').doc(uid).collection('meta').doc('profile');

  // Empty/missing key clears whatever is stored.
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    await profileRef.set({ geminiApiKeyEncrypted: FieldValue.delete() }, { merge: true });
    return res.status(200).json({ hasKey: false });
  }

  const trimmed = apiKey.trim();
  if (trimmed.length > 500) {
    return res.status(400).json({ error: 'API key is too long' });
  }
  // Google API keys are URL-safe tokens. A loose shape check (not a strict
  // AIza… match, so a new key format doesn't lock users out) keeps arbitrary
  // text from passing as a key.
  if (!/^[A-Za-z0-9._-]{20,}$/.test(trimmed)) {
    return res.status(400).json({ error: "That doesn't look like a Gemini API key." });
  }

  try {
    await profileRef.set({ geminiApiKeyEncrypted: encryptSecret(trimmed) }, { merge: true });
    return res.status(200).json({ hasKey: true });
  } catch (err) {
    // The key itself is never logged; describeError logs only the message.
    log.error('save failed', err);
    return res.status(500).json({ error: 'Failed to save API key. Please try again.' });
  }
}
