// What android/web/build.mjs writes in the code, and what only the page inside the Android app has.
declare const SHELFWORN_VERSION: string
/** From WebViewCompat.addWebMessageListener: only in the page itself, not in its workers. */
declare const android: { postMessage: (text: string) => void, onmessage: ((event: { data: string }) => void) | null }
