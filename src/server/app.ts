import { pipeline, Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type {
  AskResponse, AuthResponse, Ball, BallsResponse, ChatMessage, ChatResponse, ErrorResponse, LeaderboardResponse, MatchesResponse, MatchHistoryResponse, MatchId, Prediction,
  PredictionsResponse, SimulateResponse, User,
} from '../shared/types.js';
import type { Accounts } from './accounts.js';
import type { Ask } from './ask.js';
import type { Chat } from './chat.js';
import { ASK, createChatLimit, createFanLimit, DOWNLOADS } from './chat-limit.js';
import { safeError } from './db.js';
import { ApiError, invalid } from './errors.js';
import { acceptsGzip, compressJson, VARY } from './gzip.js';
import { openHistories, type Histories } from './history.js';
import { createLimit, type Limit } from './limit.js';
import { createLoginLimit } from './login-limit.js';
import type { Predictions } from './predictions.js';
import type { MatchStore, MatchStores } from './store.js';
import { askRequest, chatRequest, loginRequest, predictionRequest, signupRequest, simulateRequest } from './validation.js';
import { visitorAddress } from './visitor-address.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by requireLogin. */
    user: User | null;
  }
}

export interface AppOptions {
  stores: MatchStores;
  accounts: Accounts;
  predictions: Predictions;
  chat: Chat;
  ask: Ask;
  /** For match reads and `simulate`. The hub, accounts, predictions, chat and ask must share it. */
  limit?: Limit;
  /** The compressed blocks for full downloads. Whoever saves commentary must share them. */
  histories?: Histories;
  /** Called when an admin has started a match. */
  onStarted?(id: MatchId): void;
  /** Called with each visible message once it is saved. */
  onChat?(message: ChatMessage): void;
  /** On Render, the visitor's address comes from a header that its proxy sets. */
  onRender?: boolean;
  /** Folder of the built web app. Tests leave it out. */
  webRoot?: string;
  /** Where log lines go. Tests use it to check that nothing secret is logged. */
  logStream?: { write(line: string): void };
}

const MAX_LIMIT = 1000;
/** Downloads above this compressed size are limited. */
const LARGE_BYTES = 10_000_000;
/** Compressed, with its AI line. Measured on 2,000 live balls on 26 Dec 2026. */
const BYTES_PER_BALL = 30;
const HISTORY_BLOCK = 500;

type GetBalls = MatchStore['getBalls'];

const errorBody = (code: string, message: string): ErrorResponse => ({ error: { code, message } });

/** A whole number written in digits, or null. */
export function wholeNumber(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function limitOf(value: unknown): number {
  const most = wholeNumber(value);
  if (most === null || most < 1 || most > MAX_LIMIT) throw invalid(`limit must be from 1 to ${MAX_LIMIT}.`);
  return most;
}

const isUserId = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export const isMatchId = (id: string | undefined): id is MatchId => id === 'demo' || id === 'sandbox';

function matchIdOf(request: FastifyRequest): MatchId {
  const { id } = request.params as { id: string };
  if (!isMatchId(id)) throw new ApiError(404, 'not_found', 'There is no such match.');
  return id;
}

export function buildApp(options: AppOptions): FastifyInstance {
  const {
    stores, accounts, predictions, chat, ask, limit = createLimit(), histories = openHistories(stores, limit), onStarted, onChat, onRender = false, webRoot, logStream,
  } = options;
  const app = Fastify({
    // Otherwise a request in progress during a stop keeps the server open for over a minute.
    forceCloseConnections: true,
    logger: {
      level: 'warn',
      serializers: { err: safeError },
      ...(logStream && { stream: logStream }),
    },
  });

  app.setErrorHandler<Error & { statusCode?: number }>((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).headers(error.headers).send(errorBody(error.code, error.message));
    }
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(400).send(errorBody('invalid_request', 'The request is not valid.'));
    }
    request.log.error(error);
    return reply.code(500).send(errorBody('internal_error', 'Something went wrong.'));
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(errorBody('not_found', 'Not found.')),
  );

  // An empty body is allowed where the body is optional. Fastify would refuse it.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') done(null, undefined);
    else parseJson(request, body as string, done);
  });

  app.addHook('onSend', compressJson);

  app.decorateRequest('user', null);

  /** For any endpoint that needs a login. The user is read from the database every time. */
  async function requireLogin(request: FastifyRequest): Promise<void> {
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    request.user = token ? await accounts.userOf(token) : null;
    if (!request.user) throw new ApiError(401, 'unauthorized', 'Log in to do this.');
  }

  /** Use it after requireLogin. */
  async function requireAdmin(request: FastifyRequest): Promise<void> {
    if (request.user?.role !== 'admin') {
      throw new ApiError(403, 'forbidden', 'Only an admin can do this.');
    }
  }

  async function requireMatch(request: FastifyRequest): Promise<void> {
    matchIdOf(request);
  }

  app.get('/api/health', () => ({ status: 'ok' }));

  app.post('/api/auth/signup', async (request, reply): Promise<AuthResponse> => {
    const welcome = await accounts.signup(signupRequest(request.body));
    if (!welcome) throw new ApiError(409, 'email_taken', 'That email already has an account.');
    reply.code(201);
    return welcome;
  });

  const loginLimit = createLoginLimit();
  app.post('/api/auth/login', async (request): Promise<AuthResponse> => {
    const { email, password } = loginRequest(request.body);
    // An address has no spaces, so two different pairs can't give the same key.
    const attempt = loginLimit.start(`${visitorAddress(request, onRender)} ${email}`);
    if (!attempt.allowed) {
      throw new ApiError(429, 'rate_limited', 'Too many failed logins. Try again later.', {
        'Retry-After': String(attempt.retryAfterSeconds),
      });
    }
    let welcome: AuthResponse | null;
    try {
      welcome = await accounts.login(email, password);
    } catch (error) {
      attempt.forget(); // The server failed, not the password.
      throw error;
    }
    if (!welcome) throw new ApiError(401, 'invalid_credentials', 'Wrong email or password.');
    attempt.forget();
    return welcome;
  });

  // These checks run before the body is read, so a bad body can't hide a 401, 403 or 404.
  app.post(
    '/api/matches/:id/simulate',
    { onRequest: [requireLogin, requireAdmin, requireMatch] },
    async (request, reply): Promise<SimulateResponse> => {
      const matchId = matchIdOf(request);
      const wanted = simulateRequest(request.body);
      const status = await limit(() => stores[matchId].start(wanted));
      if (status === 'started') onStarted?.(matchId);
      reply.code(202);
      return { status, matchId };
    },
  );

  app.get('/api/matches', async (): Promise<MatchesResponse> => ({
    matches: await Promise.all([
      limit(() => stores.demo.getMatch()),
      limit(() => stores.sandbox.getMatch()),
    ]),
  }));

  app.get('/api/matches/:id/history', async (request): Promise<MatchHistoryResponse> => {
    const store = stores[matchIdOf(request)];
    return { matches: await limit(() => store.getFinished()) };
  });

  app.post(
    '/api/matches/:id/predictions',
    { onRequest: [requireLogin, requireMatch] },
    async (request, reply): Promise<Prediction> => {
      const pick = predictionRequest(request.body);
      const saved = await predictions.save(request.user!.id, matchIdOf(request), pick);
      if (saved === 'closed') {
        throw new ApiError(409, 'over_not_open', 'Predictions for this over are closed.');
      }
      if (saved === 'exists') {
        throw new ApiError(409, 'prediction_exists', 'You have already predicted this over.');
      }
      reply.code(201);
      return saved;
    },
  );

  app.get<{ Querystring: { matchStartSeq?: unknown } }>(
    '/api/matches/:id/predictions',
    { onRequest: [requireLogin, requireMatch] },
    async (request): Promise<PredictionsResponse> => {
      const { matchStartSeq: text } = request.query;
      const matchStartSeq = text === undefined ? undefined : wholeNumber(text);
      if (matchStartSeq === null) throw invalid('matchStartSeq must be a whole number.');
      const found = await predictions.list(request.user!.id, matchIdOf(request), matchStartSeq);
      if (!found) throw new ApiError(404, 'not_found', 'No match starts at that seq.');
      return found;
    },
  );

  app.get<{ Querystring: { limit?: unknown; userId?: unknown } }>(
    '/api/matches/:id/leaderboard',
    async (request): Promise<LeaderboardResponse> => {
      const matchId = matchIdOf(request);
      const { limit: limitText, userId } = request.query;
      const most = limitText === undefined ? Infinity : limitOf(limitText);
      if (userId !== undefined && !isUserId(userId)) throw invalid('userId must be the id of a user.');
      const leaderboard = await predictions.leaderboard(matchId);
      // The fan's own row keeps its real rank. If it is among the first, it isn't repeated.
      return { matchId, leaderboard: leaderboard.filter((entry, index) => index < most || entry.userId === userId) };
    },
  );

  const chatLimit = createChatLimit();
  app.post(
    '/api/matches/:id/chat',
    { onRequest: [requireLogin, requireMatch] },
    async (request, reply): Promise<ChatMessage> => {
      const { text } = chatRequest(request.body);
      const attempt = chatLimit.start(request.user!.id);
      if (!attempt.allowed) {
        throw new ApiError(429, 'rate_limited', 'You are sending messages too fast.', {
          'Retry-After': String(attempt.retryAfterSeconds),
        });
      }
      // "close" also follows when the fan disconnects before the response is ready.
      reply.raw.once('finish', attempt.sent);
      reply.raw.once('close', attempt.sent);
      try {
        const saved = await chat.send(request.user!, matchIdOf(request), text);
        if (saved === 'blocked') {
          throw new ApiError(422, 'message_blocked', 'This message was blocked because it looks abusive.');
        }
        onChat?.(saved);
        reply.code(201);
        return saved;
      } finally {
        if (reply.raw.destroyed) attempt.sent();
      }
    },
  );

  app.get('/api/matches/:id/chat', async (request): Promise<ChatResponse> => ({
    messages: await chat.list(matchIdOf(request)),
  }));

  const askLimit = createFanLimit(ASK);
  app.post(
    '/api/matches/:id/ask',
    { onRequest: [requireLogin, requireMatch] },
    async (request): Promise<AskResponse> => {
      const { question } = askRequest(request.body);
      const attempt = askLimit.start(request.user!.id);
      if (!attempt.allowed) {
        throw new ApiError(429, 'rate_limited', 'You are asking too fast.', {
          'Retry-After': String(attempt.retryAfterSeconds),
        });
      }
      // The minute runs from the question's arrival, however long the answer takes.
      attempt.sent();
      return ask(matchIdOf(request), question);
    },
  );

  const downloadLimit = createFanLimit(DOWNLOADS);
  /** Estimated from the number of balls, so it doesn't depend on what is in memory. */
  function limitDownload(request: FastifyRequest, balls: number): void {
    if (balls * BYTES_PER_BALL <= LARGE_BYTES) return;
    const attempt = downloadLimit.start(visitorAddress(request, onRender));
    if (!attempt.allowed) {
      throw new ApiError(429, 'rate_limited', 'Too many large downloads. Try again later, or use limit or a later since.', {
        'Retry-After': String(attempt.retryAfterSeconds),
      });
    }
    // The hour runs from the start, however long the download takes.
    attempt.sent();
  }

  app.get<{ Querystring: { since?: unknown; limit?: unknown } }>(
    '/api/matches/:id/balls',
    async (request, reply) => {
      const matchId = matchIdOf(request);
      const store = stores[matchId];
      const getBalls: GetBalls = (after, most) => limit(() => store.getBalls(after, most));
      const { since: sinceText = '0', limit: limitText } = request.query;
      const since = wholeNumber(sinceText);
      if (since === null) throw invalid('since must be a whole number of 0 or more.');
      if (limitText !== undefined) {
        const body: BallsResponse = { balls: await getBalls(since, limitOf(limitText)) };
        return body;
      }
      reply.type('application/json; charset=utf-8').headers(VARY);
      const asGzip = acceptsGzip(request);
      // Only the headers are wanted, so nothing is read or compressed.
      if (request.method === 'HEAD') return reply.send();
      if (since === 0) {
        const download = await histories[matchId].open();
        limitDownload(request, download.balls);
        const body = await download.start(asGzip);
        if (asGzip) reply.header('Content-Encoding', 'gzip');
        return reply.send(body);
      }
      // Read before replying, so a database failure still gets a proper error response.
      const first = await getBalls(since, HISTORY_BLOCK);
      if (first.length < HISTORY_BLOCK) return { balls: first } satisfies BallsResponse;
      limitDownload(request, (await limit(() => store.getLast())).seq - since);
      const body = Readable.from(ballsJson(getBalls, first));
      if (!asGzip) return reply.send(body);
      // Fastify handles an error in the result. The callback only stops it being thrown twice.
      return reply.header('Content-Encoding', 'gzip').send(pipeline(body, createGzip(), () => undefined));
    },
  );

  // The build puts a compressed copy next to each JS and CSS file.
  if (webRoot) {
    app.register(fastifyStatic, {
      root: webRoot,
      preCompressed: true,
      setHeaders(reply, path) {
        reply.header('Cache-Control', cacheControlOf(path.slice(webRoot.length)));
      },
    });
  }
  return app;
}

function cacheControlOf(path: string): string {
  // These names change with their contents.
  if (/[\\/]assets[\\/]/.test(path)) return 'public, max-age=31536000, immutable';
  // Without this, the browser asks for the tab's icon again at every change of view.
  if (/\.(png|svg)$/.test(path)) return 'public, max-age=86400';
  // Checked each time, so that a new page or service worker is never hidden by an old copy.
  return 'no-cache';
}

/** Balls after some later seq. There can still be very many, so they are read and sent in blocks. */
async function* ballsJson(getBalls: GetBalls, first: Ball[]): AsyncGenerator<string> {
  yield '{"balls":[';
  let block = first;
  let separator = '';
  while (block.length > 0) {
    yield separator + block.map((ball) => JSON.stringify(ball)).join(',');
    separator = ',';
    if (block.length < HISTORY_BLOCK) break;
    block = await getBalls(block[block.length - 1]!.seq, HISTORY_BLOCK);
  }
  yield ']}';
}
