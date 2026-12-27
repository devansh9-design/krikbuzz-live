// The built page in a real browser, without a connection (SPEC 3.14).

import { createRequire } from 'node:module';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AxeResults } from 'axe-core';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright-core';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import { scorecardOf } from '../src/shared/scorecard.js';
import type { Ball } from '../src/shared/types.js';
import { VIEWS, type ViewId } from '../src/web/views.js';
import { openBrowser } from './browser.js';
import { addFans, ballsOverRest, bowlNext, newTestPool, range, startTestServer, wipe, type Fan } from './helpers.js';

const pool = newTestPool();
const PHONE = { width: 360, height: 740 };
let roots: { first: string; second: string };
let axe: string;
let browser: Browser;
let server: RunningServer | null = null;
let port = 0;
let fan: Fan;

async function serve(webRoot = roots.first): Promise<void> {
  server = await startTestServer({ pool, webRoot, port, intervalMs: 700 });
  port = server.port;
}
async function stopServer(): Promise<void> {
  await server?.stop();
  server = null;
}

beforeAll(async () => {
  const newRoot = () => mkdtemp(join(tmpdir(), 'krikbuzz-web-'));
  roots = { first: await newRoot(), second: await newRoot() };
  // The build that is deployed. Vitest's own setting would make a development one, without a service worker.
  vi.stubEnv('NODE_ENV', 'production');
  await build({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir: roots.first, emptyOutDir: true } });
  // Other contents, so other file names, as after a change.
  await build({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir: roots.second, emptyOutDir: true, minify: false } });
  vi.unstubAllEnvs();
  axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  browser = await openBrowser();
  await wipe(pool);
  const store = await openStore(pool);
  while (!(await bowlNext(store)).result);
  while (!(await bowlNext(store)).result);
  while ((await bowlNext(store)).innings === 1);
  for (let ball = 0; ball < 20; ball++) await bowlNext(store);
  await serve();
  [fan] = (await addFans(pool, 'Asha')) as [Fan];
}, 120_000);

beforeEach(async () => {
  if (!server) await serve();
});
afterEach(async () => {
  for (const context of browser.contexts()) await context.close();
});
afterAll(async () => {
  await browser?.close();
  await stopServer();
  await pool.end();
  for (const root of Object.values(roots ?? {})) await rm(root, { recursive: true, force: true });
});

const address = () => `http://localhost:${port}/`;
const status = (page: Page) => page.locator('.connection');
const view = (page: Page, id: ViewId) => page.locator(`#view-${id}`);
async function go(page: Page, id: ViewId): Promise<void> {
  await page.locator(`nav a[href="#${id}"]`).click();
  await view(page, id).waitFor();
}
const isLive = (page: Page) => page.locator('.connection.live').waitFor({ timeout: 15_000 });
const isOffline = (page: Page) => status(page).getByText(/^Offline: saved at \d\d:\d\d$/).waitFor({ timeout: 15_000 });

interface Kept { current: { balls: Ball[] } | null; finished: { balls: Ball[] } | null }
/** What the page has stored, read behind its back. */
const kept = (page: Page) =>
  page.evaluate(() => new Promise<Kept>((resolve, reject) => {
    const request = indexedDB.open('krikbuzz', 1);
    request.onupgradeneeded = () => request.transaction!.abort();
    request.onerror = () => resolve({ current: null, finished: null });
    request.onsuccess = () => {
      const all = request.result.transaction('matches').objectStore('matches');
      const current = all.get('current');
      const finished = all.get('finished');
      finished.onsuccess = () => {
        request.result.close();
        resolve({ current: current.result ?? null, finished: finished.result ?? null });
      };
      finished.onerror = () => reject(finished.error);
    };
  }));

/** Opens the site once, until the page and both matches are on the device. */
async function visit({ isLoggedIn = false, ...options }: BrowserContextOptions & { isLoggedIn?: boolean } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: PHONE, ...options });
  if (isLoggedIn) {
    await context.addInitScript(([token, user]) => {
      localStorage.setItem('krikbuzz_token', token!);
      localStorage.setItem('krikbuzz_user', user!);
    }, [fan.token, JSON.stringify({ name: fan.name, role: 'fan' })]);
  }
  const page = await context.newPage();
  await page.goto(address());
  await isLive(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(async () => Boolean((await kept(page)).finished), { timeout: 15_000 }).toBe(true);
  return { context, page };
}

/** The scorecard on screen as plain numbers and names. */
const cardOnScreen = (page: Page) =>
  page.locator('#view-scorecard section[aria-labelledby^="innings-"]').evaluateAll((sections) =>
    sections.map((section) => ({
      tables: [...section.querySelectorAll('table')].map((table) =>
        [...table.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent!.trim()))),
      total: section.querySelector('.sums div:last-child strong')?.textContent,
      extras: section.querySelector('.sums strong')?.textContent,
      wickets: [...section.querySelectorAll('.wickets li')].map((each) => each.textContent),
    })));
const cardOf = (balls: Ball[]) =>
  scorecardOf(balls).map(({ batting, bowling, total, extras, fallOfWickets }) => ({
    tables: [
      batting.map((each) => [`${each.player} ${each.howOut ?? 'not out'}`, each.runs, each.balls, each.fours, each.sixes, each.strikeRate?.toFixed(2) ?? '-'].map(String)),
      bowling.map((each) => [each.player, each.overs, each.maidens, each.runs, each.wickets, each.economy?.toFixed(2) ?? '-'].map(String)),
    ],
    // On screen, then for a screen reader.
    total: `${total.runs}/${total.wickets}${total.runs} for ${total.wickets}`,
    extras: String(extras.total),
    wickets: fallOfWickets.map((each) => `${each.score}/${each.wicket}${each.score} for ${each.wicket} ${each.player}, ${each.overs} overs`),
  }));

async function violations(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe);
  const found = await page.evaluate(() => (window as unknown as { axe: { run(): Promise<AxeResults> } }).axe.run());
  return found.violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => `${node.html} ${node.failureSummary}`).join(' | ')}`);
}

/** The server's balls for the same seqs as those that are stored, without the lines, which can arrive later. */
const withoutLines = (balls: Ball[]) => balls.map(({ commentary: _, commentarySource: __, ...ball }) => ball);
async function sameAsServer(balls: Ball[]): Promise<Ball[]> {
  const all = await ballsOverRest(port, balls[0]!.seq - 1);
  const same = all.slice(0, balls.length);
  expect(withoutLines(balls)).toEqual(withoutLines(same));
  return same;
}

it('shows the server\'s scorecard after a reload without a connection, then goes live by itself', async () => {
  const { context, page } = await visit();
  await context.setOffline(true);
  await page.goto(`${address()}#scorecard`);
  await page.reload();
  await isOffline(page);
  expect(await page.locator('.connection.live').count()).toBe(0);
  expect(await page.locator('.pinned').innerText()).not.toMatch(/reconnecting/i);

  const { current, finished } = await kept(page);
  expect(await cardOnScreen(page)).toEqual(cardOf(await sameAsServer(current!.balls)));
  expect(await view(page, 'scorecard').getByText(/^Offline: saved at/).count()).toBe(1);
  // The score above it is the same match's.
  const total = await page.locator('.total strong').textContent();
  expect((await cardOnScreen(page)).at(-1)!.total).toBe(total);
  // A player's figures need no connection either.
  const { player, runs, balls: faced, fours, sixes } = scorecardOf(current!.balls)[0]!.batting[0]!;
  for (const id of ['live', 'scorecard'] as const) {
    await go(page, id);
    const name = id === 'live' ? view(page, id).locator('.player-name').first() : view(page, id).getByRole('button', { name: player, exact: true }).first();
    const text = await name.innerText();
    await name.click();
    const panel = page.locator('dialog[open]');
    expect(await panel.getByRole('heading', { level: 2 }).innerText()).toBe(text);
    if (id === 'scorecard') {
      const shown = await panel.getByLabel('Batting').locator('.figures dd').allInnerTexts();
      expect(shown.slice(0, 4)).toEqual([runs, faced, fours, sixes].map(String));
    }
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => document.activeElement!.textContent)).toBe(text);
  }

  // Live has the saved match's summary.
  await go(page, 'live');
  const summary = view(page, 'live').getByRole('region', { name: 'Match summary' });
  expect(await summary.locator('.bowlers tbody th').first().innerText()).toContain(current!.balls.at(-1)!.bowler);
  await go(page, 'scorecard');

  await page.getByRole('button', { name: 'Last finished match' }).click();
  const whole = await sameAsServer(finished!.balls);
  expect(whole.at(-1)!.result).not.toBeNull();
  expect(whole.at(-1)!.seq).toBe(current!.balls[0]!.seq - 1);
  expect(await cardOnScreen(page)).toEqual(cardOf(whole));
  expect(await view(page, 'scorecard').innerText()).toContain(whole.at(-1)!.result);
  await page.getByRole('button', { name: 'Current match' }).click();
  expect(await cardOnScreen(page)).toEqual(cardOf(current!.balls));

  // Back online, on the same page.
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));
  await context.setOffline(false);
  await isLive(page);
  expect(await page.getByText(/Offline: saved at/).count()).toBe(0);
  const enough = current!.balls.at(-1)!.seq + 3;
  await expect.poll(async () => (await kept(page)).current!.balls.at(-1)!.seq, { timeout: 20_000 }).toBeGreaterThan(enough);
  const { balls } = (await kept(page)).current!;
  expect(balls.map(({ seq }) => seq)).toEqual(range(balls[0]!.seq, balls.at(-1)!.seq));
  await sameAsServer(balls);
  expect(await page.evaluate(() => 'isSamePage' in window)).toBe(true);
  // The finished match is offered online too.
  await page.getByRole('button', { name: 'Last finished match' }).click();
  expect(await cardOnScreen(page)).toEqual(cardOf(whole));
}, 90_000);

it('keeps what is typed while the connection is away, sends nothing later, and misses no ball', async () => {
  const { context, page } = await visit({ isLoggedIn: true });
  const seqs: number[] = [];
  const posts: string[] = [];
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    const message = JSON.parse(String(payload)) as Ball;
    if (message.type === 'ball') seqs.push(message.seq);
  }));
  await page.reload();
  await isLive(page);
  await expect.poll(() => seqs.length, { timeout: 10_000 }).toBeGreaterThan(2);
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(request.url());
  });
  await page.evaluate(() => Object.assign(window, { isSamePage: true }));

  await context.setOffline(true);
  await isOffline(page);
  for (const id of ['predict', 'chat', 'ask', 'replay'] as const) {
    await go(page, id);
    await view(page, id).getByText(/needs a connection/).waitFor();
  }
  await go(page, 'ask');
  await page.getByLabel('Your question').fill('Who is batting?');
  await go(page, 'chat');
  await page.getByLabel('Message', { exact: true }).fill('Still typing');
  await page.getByRole('button', { name: 'Send' }).click();
  await view(page, 'chat').getByText('Not sent. Could not reach the server.').waitFor();
  await page.waitForTimeout(3000);

  posts.length = 0;
  await context.setOffline(false);
  await isLive(page);
  const count = seqs.length;
  await expect.poll(() => seqs.length, { timeout: 15_000 }).toBeGreaterThan(count + 2);
  expect(seqs).toEqual(range(seqs[0]!, seqs.at(-1)!));
  expect(await page.getByLabel('Message', { exact: true }).inputValue()).toBe('Still typing');
  expect(await page.getByText(/needs a connection/).count()).toBe(0);
  await go(page, 'ask');
  expect(await page.getByLabel('Your question').inputValue()).toBe('Who is batting?');
  expect(posts).toEqual([]);
  const { rows } = await pool.query('SELECT count(*)::integer AS count FROM chat_messages');
  expect(rows[0].count).toBe(0);
  expect(await page.evaluate(() => 'isSamePage' in window)).toBe(true);
}, 90_000);

const answers: [string, RequestListener][] = [
  ['does not answer', () => undefined],
  ['answers with the host\'s own page', (_request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Starting</title><p>Waking up</p>')],
  ['answers with errors', (_request, response) => response.writeHead(503).end('Unavailable')],
];
for (const [name, listener] of answers) {
  it(`opens with the saved match while the server is waking up and ${name}, then goes live`, async () => {
    const { page } = await visit();
    await stopServer();
    const sleeping = createServer(listener).listen(port, 'localhost');
    await new Promise((resolve) => sleeping.once('listening', resolve));
    try {
      await page.reload({ waitUntil: 'commit' });
      await isOffline(page);
      expect(await page.locator('.connection.live').count()).toBe(0);
      expect(await page.locator('#view-live .board').innerText()).toMatch(/\d+ for \d+ after/);
    } finally {
      sleeping.closeAllConnections();
      await new Promise((resolve) => sleeping.close(resolve));
    }
    await serve();
    await isLive(page);
  }, 60_000);
}

it('shows Cloudflare\'s check instead of hiding it behind the saved page', async () => {
  const { page } = await visit();
  await stopServer();
  const cloudflare = createServer((_request, response) =>
    response.writeHead(429, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' }).end('<title>Just a moment</title><p>Are you human?</p>'),
  ).listen(port, 'localhost');
  await new Promise((resolve) => cloudflare.once('listening', resolve));
  try {
    await page.reload();
    await page.getByText('Are you human?').waitFor();
  } finally {
    cloudflare.closeAllConnections();
    await new Promise((resolve) => cloudflare.close(resolve));
  }
  // Once it is passed, the site opens as usual.
  await serve();
  await page.reload();
  await isLive(page);
}, 60_000);

it('says so when nothing is saved, and on a first visit leaves it to the browser', async () => {
  const context = await browser.newContext({ viewport: PHONE });
  const page = await context.newPage();
  await context.setOffline(true);
  await expect(page.goto(address())).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
  await context.setOffline(false);
  // Its files get here, but no match does.
  await page.route('**/api/**', (route) => route.abort());
  await page.goto(address());
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  for (const id of ['live', 'scorecard'] as const) {
    await go(page, id);
    await view(page, id).getByText('No match is saved on this device yet.').waitFor();
    expect(await violations(page)).toEqual([]);
  }
  await context.setOffline(false);
  await page.unroute('**/api/**');
  await isLive(page);
}, 60_000);

it('replaces the old version, and removes its files', async () => {
  // The other tests use the first version, also if this one fails.
  onTestFinished(stopServer);
  const { context, page } = await visit();
  const cached = () => page.evaluate(async () => {
    const names = await caches.keys();
    return { names, paths: (await Promise.all(names.map(async (name) => (await caches.open(name)).keys()))).flat().map(({ url }) => new URL(url).pathname) };
  });
  const scriptOf = async (root: string) => `/assets/${(await readdir(join(root, 'assets'))).find((name) => name.endsWith('.js'))}`;
  const [oldScript, newScript] = [await scriptOf(roots.first), await scriptOf(roots.second)];
  const running = () => page.evaluate(() => new URL(document.querySelector<HTMLScriptElement>('script[src]')!.src).pathname);
  expect(newScript).not.toBe(oldScript);
  const before = await cached();
  expect(before.paths).toContain(oldScript);

  await stopServer();
  await serve(roots.second);
  // The very next opening has the new version, though the old service worker is still in charge.
  await page.reload();
  expect(await running()).toBe(newScript);
  await expect.poll(async () => (await cached()).paths.includes(oldScript), { timeout: 10_000 }).toBe(false);
  const after = await cached();
  expect(after.names).toHaveLength(1);
  expect(after.names).not.toEqual(before.names);
  expect(after.paths).toContain(newScript);
  await context.setOffline(true);
  await page.reload();
  await isOffline(page);
  expect(await running()).toBe(newScript);
}, 60_000);

const blocks: [string, () => void][] = [
  ['blocked', () => Object.defineProperty(window, 'indexedDB', { get: () => { throw new DOMException('Blocked', 'SecurityError'); } })],
  ['full', () => { IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError'); }; }],
];
for (const [name, block] of blocks) {
  it(`follows the match as before when storage is ${name}`, async () => {
    const context = await browser.newContext({ viewport: PHONE, serviceWorkers: 'block' });
    await context.addInitScript(block);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    await page.goto(address());
    await isLive(page);
    const latest = view(page, 'live').locator('.board');
    for (let change = 0; change < 3; change++) {
      const before = await latest.innerText();
      await expect.poll(() => latest.innerText(), { timeout: 15_000 }).not.toBe(before);
    }
    await context.setOffline(true);
    await status(page).getByText('Reconnecting…').waitFor();
    // It hasn't saved anything, so it doesn't say so.
    await page.waitForTimeout(4000);
    expect(await status(page).innerText()).toBe('Reconnecting…');
    await context.setOffline(false);
    await isLive(page);
    expect(problems).toEqual([]);
  }, 60_000);
}

it('keeps only the app\'s own files, and no login, reply or name', async () => {
  const { page } = await visit({ isLoggedIn: true });
  await page.reload();
  await isLive(page);
  for (const { id } of VIEWS) await go(page, id);
  await page.evaluate(() => fetch('/api/matches').then((response) => response.json()));
  await page.waitForTimeout(3500);
  const files = await page.evaluate(async () => {
    const found: { path: string; type: string; text: string }[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = (await cache.match(request))!;
        found.push({ path: new URL(request.url).pathname, type: response.headers.get('content-type')!, text: await response.text() });
      }
    }
    return found;
  });
  expect(files.map(({ path }) => path.replace(/-[\w-]{8}\./, '-*.')).sort()).toEqual([
    '/', '/apple-touch-icon.png', '/assets/bebas-neue-latin-400-*.woff2', '/assets/index-*.css', '/assets/index-*.js', '/icon-192.png', '/icon-512.png', '/icon.svg', '/manifest.webmanifest',
  ]);
  expect(files.filter(({ type }) => type.includes('application/json'))).toEqual([]);
  const everything = JSON.stringify([files, await kept(page)]);
  expect(everything).not.toContain(fan.token);
  expect(everything).not.toContain(fan.id);
  expect(everything).not.toContain('Asha');
}, 60_000);

for (const colorScheme of ['light', 'dark'] as const) {
  it(`has no axe problem offline: ${colorScheme}`, async () => {
    const { context, page } = await visit({ colorScheme, isLoggedIn: colorScheme === 'dark' });
    // First while the page stays open, then after opening it again.
    for (const isReopened of [false, true]) {
      await context.setOffline(true);
      if (isReopened) await page.reload();
      await isOffline(page);
      for (const viewport of [PHONE, { width: 1280, height: 800 }]) {
        await page.setViewportSize(viewport);
        for (const { id } of VIEWS) {
          const where = `${id} at ${viewport.width} px${isReopened ? ', reopened' : ''}`;
          await go(page, id);
          expect(await violations(page), where).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0);
        }
      }
    }
  }, 120_000);
}

it('serves the new files with the right types and cache headers', async () => {
  const get = async (path: string) => {
    const response = await fetch(new URL(path, address()));
    await response.arrayBuffer();
    return [response.status, response.headers.get('content-type')!.split(';')[0], response.headers.get('cache-control')];
  };
  expect(await get('/')).toEqual([200, 'text/html', 'no-cache']);
  expect(await get('/sw.js')).toEqual([200, 'application/javascript', 'no-cache']);
  expect(await get('/manifest.webmanifest')).toEqual([200, 'application/manifest+json', 'no-cache']);
  expect(await get('/icon-192.png')).toEqual([200, 'image/png', 'public, max-age=86400']);
  expect(await get('/icon.svg')).toEqual([200, 'image/svg+xml', 'public, max-age=86400']);
  const [script] = (await readdir(join(roots.first, 'assets'))).filter((name) => name.endsWith('.js'));
  expect(await get(`/assets/${script}`)).toEqual([200, 'application/javascript', 'public, max-age=31536000, immutable']);
  const [font] = (await readdir(join(roots.first, 'assets'))).filter((name) => name.endsWith('.woff2'));
  expect(await get(`/assets/${font}`)).toEqual([200, 'font/woff2', 'public, max-age=31536000, immutable']);
  // What the browser needs to offer an installation.
  const manifest = await (await fetch(new URL('/manifest.webmanifest', address()))).json() as { icons: { src: string; sizes: string }[] };
  expect(manifest).toMatchObject({ name: 'Krikbuzz Live', start_url: '/', display: 'standalone' });
  expect(manifest.icons.map(({ sizes }) => sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
});
