// The built page in a real browser, with a real server and a match in progress. It uses the
// Edge or Chrome that is already on this computer.

import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AxeResults } from 'axe-core';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { openStore } from '../src/server/store.js';
import type { RunningServer } from '../src/server/server.js';
import { scorecardOf } from '../src/shared/scorecard.js';
import type { Match, MatchesResponse, MatchHistoryResponse } from '../src/shared/types.js';
import { VIEWS, type ViewId } from '../src/web/views.js';
import { openBrowser } from './browser.js';
import { addFans, ballsOverRest, bowlNext, newTestPool, startTestServer, wipe, type Fan } from './helpers.js';

const pool = newTestPool();
const VIEW_IDS = VIEWS.map(({ id }) => id);
const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1280, height: 800 };
let webRoot: string;
let axe: string;
let browser: Browser;
let server: RunningServer;
let fan: Fan;

const start = (port = 0) => startTestServer({ pool, webRoot, port, intervalMs: 2500 });

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'krikbuzz-web-'));
  await build({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir: webRoot, emptyOutDir: true } });
  axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  browser = await openBrowser();

  await wipe(pool);
  // A whole match for Replay's earlier one, then a second innings in progress.
  const store = await openStore(pool);
  while (!(await bowlNext(store)).result);
  while ((await bowlNext(store)).innings === 1);
  for (let ball = 0; ball < 30; ball++) await bowlNext(store);
  server = await start();
  [fan] = (await addFans(pool, 'Asha')) as [Fan];
  await pool.query(
    `INSERT INTO predictions (user_id, match_id, cycle_no, innings, over_no, bucket, status, points)
     SELECT $1, 'demo', cycle_no, 1, 1, '6-10', 'scored', 10 FROM matches WHERE id = 'demo'`,
    [fan.id],
  );
  await pool.query(
    `INSERT INTO chat_messages (match_id, user_id, text, status, moderated_by)
     SELECT 'demo', $1, 'Message ' || n, 'visible', 'local' FROM generate_series(1, 30) AS n`,
    [fan.id],
  );
}, 120_000);

afterEach(async () => {
  for (const context of browser.contexts()) await context.close();
});
afterAll(async () => {
  await browser?.close();
  await server?.stop();
  await pool.end();
  if (webRoot) await rm(webRoot, { recursive: true, force: true });
});

async function open(hash = '', { isLoggedIn = false, ...options }: BrowserContextOptions & { isLoggedIn?: boolean } = {}) {
  const context = await browser.newContext({ viewport: PHONE, ...options });
  if (isLoggedIn) {
    await context.addInitScript(([token, user]) => {
      localStorage.setItem('krikbuzz_token', token!);
      localStorage.setItem('krikbuzz_user', user!);
    }, [fan.token, JSON.stringify({ name: fan.name, role: 'fan' })]);
  }
  const page = await context.newPage();
  await page.goto(`http://localhost:${server.port}/${hash}`);
  return page;
}

const tab = (page: Page, id: ViewId) => page.locator(`nav a[href="#${id}"]`);
const view = (page: Page, id: ViewId) => page.locator(`#view-${id}`);
/** The address changes at once, but the browser tells the page a moment later. */
async function go(page: Page, id: ViewId): Promise<void> {
  await tab(page, id).click();
  await view(page, id).waitFor();
}
const isLive = (page: Page) => page.locator('.connection.live').waitFor();
/** Everything that a view loads has arrived. */
async function isLoaded(page: Page, id: ViewId): Promise<void> {
  await isLive(page);
  await expect.poll(() => view(page, id).innerText(), { timeout: 10_000 }).not.toContain('Loading');
}

async function violations(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe);
  const { violations } = await page.evaluate(() => (window as unknown as { axe: { run(): Promise<AxeResults> } }).axe.run());
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => `${node.html} ${node.failureSummary}`).join(' | ')}`);
}

/** Things to press that are smaller than 44 px. A link inside a sentence is allowed to be. */
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, input, select, summary, nav a')]
      .filter((each) => each.checkVisibility())
      .map((each) => ({ text: each.outerHTML.slice(0, 80), box: each.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.9 || box.height < 43.9)
      .map(({ text, box }) => `${text} ${box.width}x${box.height}`),
  );

for (const colorScheme of ['light', 'dark'] as const) {
  for (const isLoggedIn of [false, true]) {
    it(`has no axe problem in any view: ${colorScheme}, logged ${isLoggedIn ? 'in' : 'out'}`, async () => {
      for (const viewport of [PHONE, DESKTOP]) {
        const page = await open('', { colorScheme, isLoggedIn, viewport });
        await isLive(page);
        expect(await page.locator('.user').isVisible()).toBe(isLoggedIn);
        for (const id of VIEW_IDS) {
          const where = `${id} at ${viewport.width} px`;
          await go(page, id);
          await isLoaded(page, id);
          expect(await violations(page), where).toEqual([]);
          expect(await smallTargets(page), where).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0);
          // The score stays in sight at the very bottom of the view: in the bar, or on Live's own board.
          await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
          const inSight = () => page.evaluate(() => {
            const score = document.querySelector('.total') ?? document.querySelector('#view-live .board .digits');
            const box = score!.getBoundingClientRect();
            return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
          });
          await expect.poll(inSight, { message: where }).toBe(true);
        }
        if (!isLoggedIn) {
          await page.locator('.account summary').click();
          expect(await violations(page), 'login form').toEqual([]);
          expect(await smallTargets(page), 'login form').toEqual([]);
          const notice = 'Demo for people aged 18 or over, outside the EEA, Switzerland and the UK.';
          expect(await page.locator('footer').getByText(notice, { exact: true }).isVisible()).toBe(true);
          expect(await page.locator('.account').getByText(notice).count()).toBe(0);
          await page.getByRole('button', { name: 'Create an account' }).click();
          expect(await page.locator('.account').getByText(notice, { exact: true }).isVisible()).toBe(true);
          // axe checks the contrast of both.
          expect(await violations(page), 'sign-up form').toEqual([]);
          expect(await smallTargets(page), 'sign-up form').toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'sign-up form').toBeLessThanOrEqual(0);
          if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/signup-${colorScheme}-${viewport.width}.png`, fullPage: true });
        }
        await page.context().close();
      }
    }, 120_000);
  }
}

it('changes views without a new connection, a reload or losing anything typed', async () => {
  const page = await open('', { isLoggedIn: true });
  const sockets: string[] = [];
  const requests: string[] = [];
  const scripts: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    // Points are loaded again after each over, whatever is on screen. The tab's icon is looked up
    // at every change of address, but comes from the browser's cache.
    if (!/\/(predictions|leaderboard|icon\.svg)$/.test(pathname)) requests.push(pathname);
    if (request.resourceType() === 'script') scripts.push(pathname);
  });
  await page.reload();
  await isLive(page);
  await go(page, 'replay');
  await isLoaded(page, 'replay');
  await go(page, 'chat');
  await isLoaded(page, 'chat');
  await page.getByLabel('Message', { exact: true }).fill('Half a mess');
  await go(page, 'ask');
  await page.getByLabel('Your question').fill('Who is');
  await go(page, 'predict');
  const pick = view(page, 'predict').getByRole('button', { name: /^6-10 runs in over/ });
  await pick.click();
  await view(page, 'predict').getByText(/Your pick for over \d+: 6-10 runs/).waitFor();
  expect(sockets).toHaveLength(1);
  expect(scripts).toHaveLength(1);
  requests.length = 0;

  for (const id of [...VIEW_IDS, ...VIEW_IDS]) {
    await go(page, id);
    expect(await page.locator('.view:visible').count()).toBe(1);
  }
  expect(await page.getByLabel('Your question').inputValue()).toBe('Who is');
  await go(page, 'chat');
  expect(await page.getByLabel('Message', { exact: true }).inputValue()).toBe('Half a mess');
  // The newest message is in sight.
  expect(await page.locator('.messages').evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight)).toBeLessThan(2);
  await go(page, 'predict');
  expect(await view(page, 'predict').locator('.predictions').first().innerText()).toMatch(/6-10/);
  expect(requests).toEqual([]);
  expect(sockets).toHaveLength(1);

  // And balls still arrive.
  const score = page.locator('.total');
  const before = await score.innerText();
  await expect.poll(() => score.innerText(), { timeout: 15_000 }).not.toBe(before);
}, 60_000);

it('keeps what is typed in the login form', async () => {
  const page = await open();
  await isLive(page);
  await page.locator('.account summary').click();
  await page.getByLabel('Email').fill('asha@example.com');
  await go(page, 'chat');
  await go(page, 'live');
  expect(await page.getByLabel('Email').inputValue()).toBe('asha@example.com');
});

it('opens a view from the address, follows Back and Forward, and moves the focus', async () => {
  const page = await open('#chat');
  await isLive(page);
  const focused = () => page.evaluate(() => document.activeElement!.textContent);
  expect(await view(page, 'chat').isVisible()).toBe(true);
  expect(await page.title()).toBe('Chat | Krikbuzz Live');
  // Opening the page leaves the focus alone.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await go(page, 'scorecard');
  expect(await focused()).toBe('Scorecard');
  expect(await tab(page, 'scorecard').getAttribute('aria-current')).toBe('page');
  await tab(page, 'ask').focus();
  await page.keyboard.press('Enter');
  await view(page, 'ask').waitFor();
  expect(await focused()).toBe('Ask the match');
  await page.goBack();
  await view(page, 'scorecard').waitFor();
  expect(await focused()).toBe('Scorecard');
  await page.goBack();
  await view(page, 'chat').waitFor();
  await page.goForward();
  await view(page, 'scorecard').waitFor();
  expect(await page.title()).toBe('Scorecard | Krikbuzz Live');

  await page.goto(`http://localhost:${server.port}/#nothing`);
  await view(page, 'live').waitFor();
});

it('shows the scorecard of the current match', async () => {
  const page = await open('#scorecard');
  await isLoaded(page, 'scorecard');
  const { matches } = (await (await fetch(`http://localhost:${server.port}/api/matches`)).json()) as MatchesResponse;
  const match: Match = matches[0]!;
  const [first] = scorecardOf(await ballsOverRest(server.port, match.matchStartSeq - 1));
  const section = page.locator('section[aria-labelledby="innings-1"]');
  const names = (index: number) => section.locator('table').nth(index).locator('tbody th').allInnerTexts();
  expect((await names(0)).map((text) => text.split('\n')[0]!.trim())).toEqual(first!.batting.map(({ player }) => player));
  expect(await names(1)).toEqual(first!.bowling.map(({ player }) => player));
  expect(await section.locator('.sums').innerText()).toContain(`${first!.total.runs}/${first!.total.wickets}`);
  expect(await section.locator('.wickets li').count()).toBe(first!.fallOfWickets.length);

  // The second innings follows the pinned score, ball by ball.
  const both = () => page.evaluate(() => [
    document.querySelector('.total strong')!.textContent,
    document.querySelector('section[aria-labelledby="innings-2"] .sums div:last-child strong')?.textContent,
  ]);
  for (let check = 0; check < 5; check++) {
    const [pinned, card] = await both();
    expect(card).toBe(pinned);
    await page.waitForTimeout(700);
  }
});

it('shows the match summary in Live and Replay, with real headers, outside every live region', async () => {
  const page = await open();
  await isLoaded(page, 'live');
  await go(page, 'replay');
  await isLoaded(page, 'replay');
  const replay = view(page, 'replay');
  await replay.getByLabel('Jump to over').selectOption('1.12');
  await replay.getByRole('button', { name: 'Go to over' }).click();
  await replay.getByRole('button', { name: 'Pause' }).click();
  for (const id of ['live', 'replay'] as const) {
    await go(page, id);
    const summary = view(page, id).getByRole('region', { name: 'Match summary' });
    await expect.poll(() => summary.getByRole('row').count()).toBeGreaterThanOrEqual(3);
    expect(await summary.getByRole('columnheader').allTextContents()).toEqual([
      'Bowler', 'OOvers', 'MMaidens', 'RRuns', 'WWickets', 'EconEconomy',
    ]);
    if (id === 'replay') expect(await summary.getByText('Last 5 overs').count()).toBe(1);
    const board = view(page, id).getByRole('region', { name: 'Scoreboard' });
    expect(await board.getByText('on strike').count()).toBe(1);
    // A chase is on in Live, and the replay is in the first innings.
    expect(await board.locator('dt').allInnerTexts()).toEqual(
      id === 'live' ? ['Target', 'To win', 'Balls left', 'Last out'] : ['Extras', 'Balls left', 'Partnership', 'Last out']);
    // The latest over's balls aren't repeated among the recent ones.
    const over = /^Over (\d+), /.exec(await view(page, id).locator('.this-over h3').innerText())![1]!;
    expect(await summary.locator('.recent .muted').allInnerTexts()).not.toContain(`Over ${over}`);
    expect(await summary.evaluate((each) => each.closest('[aria-live], [role=status], [role=alert], [role=log]') === null)).toBe(true);
  }
});

it('shows the score bar on Live only once the board has scrolled away, and moves nothing', async () => {
  const page = await open();
  await isLoaded(page, 'live');
  const bar = page.locator('.total');
  const heightOf = () => page.evaluate(() => document.documentElement.scrollHeight);
  expect(await bar.count()).toBe(0);
  const height = await heightOf();
  await page.evaluate(() => scrollTo(0, 200));
  await page.waitForTimeout(200);
  expect(await bar.count()).toBe(0);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await bar.waitFor();
  expect(Math.abs((await heightOf()) - height)).toBeLessThan(150);
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => bar.count()).toBe(0);
  await go(page, 'chat');
  await bar.waitFor();
  await go(page, 'live');
  await expect.poll(() => bar.count()).toBe(0);
});

it('reads the score as a sentence, not as separate tiles', async () => {
  const page = await open();
  await isLoaded(page, 'live');
  const heard = await page.locator('#view-live .board').ariaSnapshot();
  expect(heard).toMatch(/\d+ for \d+ after \d+\.\d overs/);
  expect(heard).not.toContain('Total');
  await go(page, 'chat');
  expect(await page.locator('.now').ariaSnapshot()).toMatch(/\d+ for \d+/);
  expect(await page.locator('.now').ariaSnapshot()).not.toMatch(/\d\/\d/);
});

it('predicts from Live with one tap, and tells a screen reader by moving the focus', async () => {
  const [fresh] = (await addFans(pool, 'Meera')) as [Fan];
  const context = await browser.newContext({ viewport: PHONE });
  await context.addInitScript(([token, user]) => {
    localStorage.setItem('krikbuzz_token', token!);
    localStorage.setItem('krikbuzz_user', user!);
  }, [fresh.token, JSON.stringify({ name: fresh.name, role: 'fan' })]);
  const page = await context.newPage();
  await page.goto(`http://localhost:${server.port}/`);
  const strip = page.locator('#view-live .strip');
  await strip.getByRole('button', { name: /^6-10 runs in over/ }).click();
  await strip.getByText(/Your pick: 6-10 runs/).waitFor();
  expect(await strip.evaluate((each) => document.activeElement === each)).toBe(true);
  expect(await strip.locator('[role=status], [aria-live]').count()).toBe(0);
  await go(page, 'predict');
  expect(await view(page, 'predict').locator('.pick').innerText()).toMatch(/6-10 runs/);
});

/** Puts the longest name and figures in a batter's row for a moment, and measures it. */
const longestRow = (page: Page, id: ViewId = 'live') =>
  view(page, id).locator('.batters li').first().evaluate((row) => {
    const copy = row.cloneNode(true) as HTMLElement;
    (copy.querySelector('.player-name') ?? copy.querySelector('.player')!).textContent = 'Kabir Ashbourne-Vale';
    copy.querySelector('.faced')!.textContent = '60 balls';
    copy.querySelector('.more')!.innerHTML = '<span class="strike">on strike</span><span>12 fours, 10 sixes, SR 245.45</span>';
    row.parentElement!.append(copy);
    const boxOf = (selector: string) => copy.querySelector(selector)!.getBoundingClientRect();
    const found = {
      height: copy.getBoundingClientRect().height,
      nameEnds: boxOf('.player').right,
      ballsStart: boxOf('.faced').left,
      heard: copy.innerText,
      cut: [...copy.querySelectorAll('.player, .player-name, .faced, .more, .more > :last-child')].filter((each) => each.scrollWidth > each.clientWidth).map((each) => each.className),
    };
    copy.remove();
    return found;
  });

/** The device's own font, but wider, as some devices have. Fails if it changes nothing. */
async function useWiderFont(page: Page, percent: number): Promise<void> {
  const widthOf = () => page.evaluate(() => {
    const text = document.body.appendChild(document.createElement('span'));
    text.style.cssText = 'position: absolute; font-size: 100px; font-weight: 600';
    text.textContent = 'Kabir Ashbourne-Vale';
    const { width } = text.getBoundingClientRect();
    text.remove();
    return width;
  });
  await page.evaluate(() => document.querySelector('#wider-font')?.remove());
  const before = await widthOf();
  await page.evaluate(async (percent) => {
    const face = (weight: number, ...names: string[]) =>
      `@font-face { font-family: Wider; font-weight: ${weight}; size-adjust: ${percent}%; src: ${names.map((name) => `local('${name}')`).join(', ')}; }`;
    const style = document.head.appendChild(document.createElement('style'));
    style.id = 'wider-font';
    style.textContent = [
      face(400, 'Segoe UI', 'Arial', 'Helvetica', 'DejaVu Sans', 'Liberation Sans'),
      face(600, 'Segoe UI Semibold', 'Arial Bold', 'Helvetica Bold', 'DejaVu Sans Bold', 'Liberation Sans Bold'),
      face(700, 'Segoe UI Bold', 'Arial Bold', 'Helvetica Bold', 'DejaVu Sans Bold', 'Liberation Sans Bold'),
      'body { font-family: Wider, system-ui, sans-serif; }',
    ].join('\n');
    await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 16px Wider`)));
  }, percent);
  expect((await widthOf()) / before).toBeGreaterThan(percent / 100 - 0.03);
}

it('fits the longest names at 360 px in both innings and between them', async () => {
  const { matches } = (await (await fetch(`http://localhost:${server.port}/api/matches`)).json()) as MatchesResponse;
  const all = await ballsOverRest(server.port, matches[0]!.matchStartSeq - 1);
  const firstInnings = all.filter(({ innings }) => innings === 1).length;
  const wicket = all.findIndex((ball) => ball.wicket) + 1;
  const heights: number[] = [];
  for (const [name, count] of [
    ['first innings', 50], ['new batter', wicket], ['after a wicket', wicket + 1], ['between', firstInnings], ['chase', all.length],
  ] as const) {
    const last = all[count - 1]!;
    const balls = JSON.parse(JSON.stringify(all.slice(0, count))
      .replaceAll(last.striker, 'Kabir Ashbourne-Vale').replaceAll(last.nonStriker, 'Desmond Quarrington').replaceAll(last.bowler, 'Jasper Nettlecombe'));
    const context = await browser.newContext({ viewport: PHONE });
    const page = await context.newPage();
    await page.route(/\/balls\?/, (route) => {
      const since = Number(new URL(route.request().url()).searchParams.get('since'));
      return route.fulfill({ json: { balls: balls.filter(({ seq }: { seq: number }) => seq > since) } });
    });
    // Connected, but no more balls.
    await page.routeWebSocket(/\/ws/, () => undefined);
    await page.goto(`http://localhost:${server.port}/`);
    await isLoaded(page, 'live');
    if (name !== 'between') heights.push(await page.locator('#view-live .board').evaluate((board) => board.getBoundingClientRect().height));
    // Replay's board is narrower. Both must have room for a long innings, with the strike.
    if (name === 'chase') {
      const plain = await longestRow(page);
      for (const [font, percent] of [['the usual font', 100], ['a wider font', 110], ['a very wide font', 150]] as const) {
        if (percent > 100) await useWiderFont(page, percent);
        for (const id of ['replay', 'live'] as const) {
          await go(page, id);
          await isLoaded(page, id);
          const row = await longestRow(page, id);
          const where = `${id}, ${font}`;
          expect(row.height, where).toBe(plain.height);
          // Whatever the font, the name never reaches the balls, and all of it is there to be read out.
          expect(row.nameEnds, where).toBeLessThanOrEqual(row.ballsStart);
          expect(row.heard, where).toContain('Kabir Ashbourne-Vale');
          if (percent <= 110) expect(row.cut, where).toEqual([]);
          else expect(row.cut, where).toContain(id === 'live' ? 'player-name' : 'player');
        }
      }
      // The checks below then cover the rest of the page with the wider font.
      await useWiderFont(page, 110);
    }
    const tooWide = await page.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ['the page'] : []),
      ...[...document.querySelectorAll('.board .tile, .player, .more, .over li, .rates, .side, .strip')]
        .filter((each) => each.clientWidth > 0 && each.scrollWidth > each.clientWidth + 1)
        .map((each) => each.outerHTML.slice(0, 100)),
    ]);
    expect(tooWide, name).toEqual([]);
    expect(await page.getByText('End of the first innings.').count(), name).toBe(name === 'between' ? 1 : 0);
    expect(await violations(page), name).toEqual([]);
    await context.close();
  }
  // Neither a wicket, a change of strike nor a longer line makes the board jump.
  expect(new Set(heights).size, String(heights)).toBe(1);
});

it('announces only what the page means to announce', async () => {
  // Logged in, Live has the prediction strip too.
  const page = await open('', { isLoggedIn: true });
  await isLoaded(page, 'live');
  const regions = await page.locator('[aria-live], [role=status], [role=alert], [role=log]').evaluateAll((all) =>
    all.filter((each) => each.checkVisibility()).map((each) => each.className));
  // The connection, and the hidden line for wickets and results.
  expect(regions).toEqual(['connection live', 'hidden']);
});

it('pauses a replay while another view is open, and keeps its place', async () => {
  const page = await open('#replay');
  await isLoaded(page, 'replay');
  const replay = view(page, 'replay');
  await replay.getByRole('button', { name: 'Earlier match' }).click();
  await replay.getByText('Replay: earlier match').waitFor();
  await replay.getByLabel('Speed').selectOption('10');
  const place = async () => Number(/Ball (\d+) of/.exec((await replay.locator('.controls').textContent())!)![1]);
  await expect.poll(place).toBeGreaterThan(3);
  await go(page, 'chat');
  const before = await place();
  await page.waitForTimeout(1500);
  expect(await place()).toBe(before);
  await go(page, 'replay');
  await expect.poll(place).toBeGreaterThan(before);

  await replay.getByRole('button', { name: 'Current match' }).click();
  await replay.getByText('Replay: current match').waitFor();
  expect(await replay.getByRole('button', { name: 'Current match' }).count()).toBe(0);
});

it('lists the finished matches in Replay, and plays the chosen one, by keyboard', async () => {
  const page = await open('#replay', { colorScheme: 'dark' });
  await isLoaded(page, 'replay');
  const picker = page.locator('.picker');
  await picker.locator('summary').focus();
  await page.keyboard.press('Enter');
  const { matches } = (await (await fetch(`http://localhost:${server.port}/api/matches/demo/history`)).json()) as MatchHistoryResponse;
  const choices = picker.getByRole('button');
  await expect.poll(() => choices.count()).toBe(matches.length + 1);
  expect(await choices.first().innerText()).toContain('Current match');
  expect(await choices.first().getAttribute('aria-current')).toBe('true');
  const [match] = matches;
  const row = await choices.nth(1).innerText();
  for (const text of [match!.result, match!.venue, ...match!.innings.map(({ score, wickets }) => `${score}/${wickets}`)]) expect(row).toContain(text);
  expect(await violations(page)).toEqual([]);

  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/balls')) asked.push(new URL(request.url()).search);
  });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await view(page, 'replay').getByText('Replay: earlier match').waitFor();
  expect(asked).toEqual([`?since=${match!.matchStartSeq - 1}&limit=${match!.lastSeq - match!.matchStartSeq + 1}`]);
  expect(await picker.evaluate((each) => (each as HTMLDetailsElement).open)).toBe(false);
  expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('Choose a match');
  // The list is still there, with no new request, and marks what is playing.
  await page.keyboard.press('Enter');
  expect(await choices.nth(1).getAttribute('aria-current')).toBe('true');
  await choices.first().click();
  await view(page, 'replay').getByText('Replay: current match').waitFor();
});

it('says when the list of matches is loading, empty or failed, and fits 20 long ones', async () => {
  const page = await open();
  let answer: 'wait' | 'fail' | 'empty' | 'full' = 'wait';
  const innings = (team: string, wickets: number) => ({ team, score: 218, wickets, overs: '20.0' });
  const full = Array.from({ length: 20 }, (_, index) => ({
    matchStartSeq: 5000 - index * 250, lastSeq: 5249 - index * 250, team1: 'Midnight Badgers', team2: 'Copper Herons',
    innings: [innings('Midnight Badgers', 10), innings('Copper Herons', 10)],
    result: 'Midnight Badgers won by 10 wickets', venue: 'Lantern Hill Stadium', endedAt: '2026-12-27T10:00:00.000Z',
  }));
  await page.route('**/history', (route) => {
    if (answer === 'wait') return new Promise<void>(() => {});
    if (answer === 'fail') return route.abort();
    return route.fulfill({ json: { matches: answer === 'full' ? full : [] } });
  });
  await go(page, 'replay');
  await isLoaded(page, 'replay');
  const picker = page.locator('.picker');
  const reopen = async () => {
    for (let press = 0; press < 2; press++) await picker.locator('summary').click();
  };
  await picker.locator('summary').click();
  await picker.getByText('Loading finished matches…').waitFor();
  // The current match can be chosen meanwhile.
  expect(await picker.getByRole('button').count()).toBe(1);

  answer = 'fail';
  await reopen();
  await picker.getByRole('alert').waitFor();
  expect(await picker.getByRole('alert').innerText()).toContain('Could not reach the server.');
  expect(await violations(page)).toEqual([]);
  answer = 'empty';
  await picker.getByRole('button', { name: 'Try again' }).click();
  await picker.getByText('No match has finished yet.').waitFor();
  expect(await picker.getByRole('alert').count()).toBe(0);
  expect(await violations(page)).toEqual([]);

  answer = 'full';
  await page.reload();
  await isLoaded(page, 'replay');
  await picker.locator('summary').click();
  await expect.poll(() => picker.getByRole('button').count()).toBe(21);
  expect(await violations(page)).toEqual([]);
  expect(await smallTargets(page)).toEqual([]);
  const tooWide = await picker.evaluate((each) => [each, ...each.querySelectorAll('*')]
    .filter((part) => !part.closest('.hidden') && part.clientWidth > 0 && part.scrollWidth > part.clientWidth + 1).map((part) => part.outerHTML.slice(0, 80)));
  expect(tooWide).toEqual([]);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/picker.png` });
});

for (const colorScheme of ['light', 'dark'] as const) {
  it(`opens a player's figures from Live and Scorecard, by keyboard: ${colorScheme}`, async () => {
    const page = await open('', { colorScheme });
    await isLive(page);
    const { matches } = (await (await fetch(`http://localhost:${server.port}/api/matches`)).json()) as MatchesResponse;
    // Someone out in this match, so that their figures no longer change.
    const balls = await ballsOverRest(server.port, matches[0]!.matchStartSeq - 1);
    const [first] = scorecardOf(balls);
    const batter = first!.batting.find(({ balls, howOut }) => howOut !== null && balls > 0)!;
    const bowler = first!.bowling[0]!;
    const panel = page.locator('dialog[open]');
    const figures = () => panel.locator('.figures > div').evaluateAll((all) =>
      Object.fromEntries(all.map((each) => [each.querySelector('dt')!.textContent, each.querySelector('dd')!.textContent])));
    const focused = () => page.evaluate(() => document.activeElement!.textContent);

    for (const id of ['live', 'scorecard'] as const) {
      await go(page, id);
      await isLoaded(page, id);
      // On Live, the bowlers stay longest: a batter may be out at any ball.
      const name = id === 'live'
        ? view(page, id).locator('.bowlers .player-name').first()
        : view(page, id).getByRole('button', { name: batter.player, exact: true }).first();
      const text = await name.innerText();
      await name.focus();
      await page.keyboard.press('Enter');
      expect(await panel.getAttribute('aria-labelledby')).toBe('player-panel-title');
      expect(await panel.getByRole('heading', { level: 2 }).innerText()).toBe(text);
      expect(await focused()).toBe('Close');
      expect(await violations(page)).toEqual([]);
      expect(await smallTargets(page)).toEqual([]);
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/panel-${id}-${colorScheme}.png` });
      await page.keyboard.press('Escape');
      await expect.poll(() => panel.count()).toBe(0);
      expect(await focused()).toBe(text);
    }

    const card = view(page, 'scorecard').locator('section').first();
    await card.getByRole('button', { name: batter.player, exact: true }).first().click();
    const { runs, balls: faced, fours, sixes, strikeRate, howOut } = batter;
    expect(await figures()).toMatchObject({
      Runs: String(runs), Balls: String(faced), '4s': String(fours), '6s': String(sixes), 'Strike rate': strikeRate!.toFixed(2),
    });
    expect(await panel.innerText()).toContain(howOut!);
    await panel.getByRole('button', { name: 'Close' }).click();
    expect(await focused()).toBe(batter.player);
    await card.locator('table').nth(1).getByRole('button', { name: bowler.player, exact: true }).click();
    expect(await panel.getByLabel('Bowling').innerText()).toContain(bowler.overs);
    expect(await page.evaluate(() => {
      const dialog = document.querySelector('dialog[open]')!;
      return dialog.scrollWidth - dialog.clientWidth;
    })).toBe(0);

    // Back changes the view, and a panel left open must not block the new one.
    await page.goBack();
    await view(page, 'live').waitFor();
    await expect.poll(() => panel.count()).toBe(0);
    await expect.poll(focused).toBe('Live');
    await go(page, 'replay');
    await isLoaded(page, 'replay');
    expect(await view(page, 'replay').locator('.player-name').count()).toBe(0);
  });
}

it('has a loading state and an error with a retry in every view', async () => {
  const context = await browser.newContext({ viewport: PHONE });
  const page = await context.newPage();
  let answer: 'wait' | 'fail' | 'work' = 'wait';
  const waiting: (() => void)[] = [];
  await page.route('**/api/**', async (route) => {
    if (answer === 'wait') await new Promise<void>((resolve) => waiting.push(resolve));
    return answer === 'work' ? route.continue() : route.abort();
  });
  await page.goto(`http://localhost:${server.port}/`);
  for (const id of VIEW_IDS) {
    await go(page, id);
    expect(await view(page, id).innerText()).toContain('Loading the match…');
  }
  answer = 'fail';
  waiting.forEach((go) => go());
  await page.getByRole('alert').waitFor();
  await page.evaluate(axe);
  for (const id of VIEW_IDS) {
    await go(page, id);
    expect(await view(page, id).getByRole('alert').innerText()).toContain('Could not reach the server.');
    expect(await view(page, id).getByRole('button', { name: 'Try again' }).isVisible()).toBe(true);
    expect(await violations(page)).toEqual([]);
  }
  answer = 'work';
  await view(page, 'ask').getByRole('button', { name: 'Try again' }).press('Enter');
  await isLive(page);
  // The button has gone, so the focus moves to the heading instead of being lost.
  expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('Ask the match');
});

it('retries the chat and the leaderboard by themselves', async () => {
  const context = await browser.newContext({ viewport: PHONE });
  const page = await context.newPage();
  let isBroken = true;
  await page.route(/\/(chat|leaderboard)(\?|$)/, (route) => (isBroken ? route.abort() : route.continue()));
  await page.goto(`http://localhost:${server.port}/#chat`);
  await view(page, 'chat').getByRole('alert').waitFor();
  await go(page, 'predict');
  await view(page, 'predict').getByRole('alert').waitFor();
  isBroken = false;
  await view(page, 'predict').getByRole('button', { name: 'Try again' }).click();
  await view(page, 'predict').getByRole('table').waitFor();
  await go(page, 'chat');
  await view(page, 'chat').getByText('Message 30', { exact: true }).waitFor();
});

// Last, because it restarts the server.
it('says that it is reconnecting in every view, and recovers', async () => {
  const page = await open('', { isLoggedIn: true });
  await isLive(page);
  await go(page, 'chat');
  await page.getByLabel('Message', { exact: true }).fill('Still here');
  const { port } = server;
  await server.stop();
  await page.getByText('Reconnecting…').waitFor();
  for (const id of VIEW_IDS) {
    await go(page, id);
    expect(await page.getByText('Reconnecting…').isVisible()).toBe(true);
    if (id === 'live') expect(await violations(page)).toEqual([]);
  }
  server = await start(port);
  await page.locator('.connection.live').waitFor({ timeout: 15_000 });
  await go(page, 'chat');
  expect(await page.getByLabel('Message', { exact: true }).inputValue()).toBe('Still here');
}, 60_000);
