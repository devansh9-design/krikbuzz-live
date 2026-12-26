// The service worker: keeps the app's own files, so that the page opens without a connection.
// The build fills in the two values below (vite.config.ts). It never touches the API, a login or
// the WebSocket: whatever isn't one of these files goes to the network as if this weren't here.

const VERSION = '__VERSION__';
/** Paths of the built files, and "/" for the page. */
const FILES = '__FILES__';

const PREFIX = 'krikbuzz-';
const CACHE = PREFIX + VERSION;
/** A sleeping server can take a minute. After this long, the saved page opens instead. */
const PAGE_WAIT_MS = 4000;

/** The host can answer with a page of its own while the server is waking up. */
const isOurPage = (html) => html.includes('<meta name="application-name" content="Krikbuzz Live"');

/** Cloudflare, in front of the host, can ask for proof of a human. Only the visitor can answer, so they must see it. */
const isCheck = (page) => page.headers.get('cf-mitigated') === 'challenge';

async function install() {
  const cache = await caches.open(CACHE);
  try {
    const page = await fetch('/', { cache: 'no-store' });
    const html = await page.clone().text();
    // During a deployment the old server can still answer, and its page needs other files.
    const isThisVersion = isOurPage(html) && FILES.every((path) => !path.startsWith('/assets/') || html.includes(path));
    if (!page.ok || !isThisVersion) throw new Error('This version is not being served yet');
    await cache.put('/', page);
    await cache.addAll(FILES.filter((path) => path !== '/').map((path) => new Request(path, { cache: 'no-cache' })));
  } catch (error) {
    // The browser tries again the next time the page opens. The old version stays until then.
    await caches.delete(CACHE);
    throw error;
  }
}

async function removeOldFiles() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
}

/** From the network, so that a new deployment is never hidden. The saved page is only for when that fails. */
async function openPage(request) {
  const saved = await caches.open(CACHE).then((cache) => cache.match('/'));
  const fromNetwork = fetch(request);
  if (!saved) return fromNetwork;
  const ours = fromNetwork.then(async (page) => {
    if (isCheck(page)) return page;
    return page.ok && isOurPage(await page.clone().text()) ? page : saved;
  }).catch(() => saved);
  const tooLate = new Promise((resolve) => setTimeout(() => resolve(saved), PAGE_WAIT_MS));
  return Promise.race([ours, tooLate]);
}

async function openFile(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request, { ignoreVary: true })) ?? fetch(request);
}

self.addEventListener('install', (event) => {
  // An open page has already loaded everything it needs, so the new version needn't wait for it.
  self.skipWaiting();
  event.waitUntil(install());
});

self.addEventListener('activate', (event) => event.waitUntil(removeOldFiles()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (pathname === '/') event.respondWith(openPage(request));
  } else if (pathname !== '/' && FILES.includes(pathname)) event.respondWith(openFile(request));
});
