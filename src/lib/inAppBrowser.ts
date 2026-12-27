// Browsers built into other apps. Google refuses sign-in inside them
// ("disallowed_useragent"), and it's the app's only way to sign in, so anyone
// who opened a public link there has to move to their real browser to save it.
// Matched by name, plus Android's own WebView marker. iOS has no such marker:
// a missing "Safari/" would also match this app on the home screen.
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Snapchat|Pinterest|LinkedInApp|Twitter for|BytedanceWebview|musical_ly|TikTok|MicroMessenger|\bLine\/|; wv\)/;

export const isInAppBrowser = (userAgent = navigator.userAgent): boolean => IN_APP.test(userAgent);
