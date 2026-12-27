import { describe, expect, it } from 'vitest';
import { isInAppBrowser } from './inAppBrowser';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9';

describe('isInAppBrowser', () => {
  it("recognises other apps' built-in browsers", () => {
    for (const ua of [
      `${IPHONE} Mobile/15E148 Instagram 389.0.0.0`,
      `${IPHONE} Mobile/15E148 [FBAN/FBIOS;FBAV/520.0.0]`,
      `${IPHONE} Mobile/15E148 [FBAN/MessengerForiOS;FBAV/500.0.0]`,
      `${IPHONE} Mobile/15E148 Safari Line/15.1.0`,
      `${ANDROID} Build/AP4A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0 Mobile Safari/537.36`,
    ]) expect(isInAppBrowser(ua)).toBe(true);
  });

  it('leaves real browsers and the installed app alone', () => {
    for (const ua of [
      `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`,
      `${IPHONE} CriOS/138.0 Mobile/15E148 Safari/604.1`,
      `${IPHONE} Mobile/15E148`, // on the iPhone home screen
      `${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36`,
    ]) expect(isInAppBrowser(ua)).toBe(false);
  });
});
