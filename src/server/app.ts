import { Readable } from 'node:stream';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Ball, BallsResponse, ErrorResponse, MatchesResponse } from '../shared/types.js';
import { safeError } from './db.js';
import type { MatchStore } from './store.js';

export interface AppOptions {
  store: MatchStore;
  /** Folder of the built web app. Tests leave it out. */
  webRoot?: string;
  /** Where log lines go. Tests use it to check that nothing secret is logged. */
  logStream?: { write(line: string): void };
}

const MAX_LIMIT = 1000;
const HISTORY_BLOCK = 500;

const errorBody = (code: string, message: string): ErrorResponse => ({ error: { code, message } });

/** A whole number written in digits, or null. */
export function wholeNumber(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export function buildApp({ store, webRoot, logStream }: AppOptions): FastifyInstance {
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
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(400).send(errorBody('invalid_request', 'The request is not valid.'));
    }
    request.log.error(error);
    return reply.code(500).send(errorBody('internal_error', 'Something went wrong.'));
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(errorBody('not_found', 'Not found.')),
  );

  app.get('/api/health', () => ({ status: 'ok' }));

  app.get('/api/matches', async (): Promise<MatchesResponse> => ({
    matches: [await store.getMatch()],
  }));

  app.get<{ Params: { id: string }; Querystring: { since?: unknown; limit?: unknown } }>(
    '/api/matches/:id/balls',
    async (request, reply) => {
      if (!store.hasMatch(request.params.id)) {
        return reply.code(404).send(errorBody('not_found', 'There is no such match.'));
      }
      const { since: sinceText = '0', limit: limitText } = request.query;
      const since = wholeNumber(sinceText);
      if (since === null) {
        return reply
          .code(400)
          .send(errorBody('invalid_request', 'since must be a whole number of 0 or more.'));
      }
      if (limitText !== undefined) {
        const limit = wholeNumber(limitText);
        if (limit === null || limit < 1 || limit > MAX_LIMIT) {
          return reply
            .code(400)
            .send(errorBody('invalid_request', `limit must be from 1 to ${MAX_LIMIT}.`));
        }
        const body: BallsResponse = { balls: await store.getBalls(since, limit) };
        return body;
      }
      // Read before replying, so a database failure still gets a proper error response.
      const first = await store.getBalls(since, HISTORY_BLOCK);
      return reply
        .type('application/json; charset=utf-8')
        .send(Readable.from(ballsJson(store, first)));
    },
  );

  if (webRoot) app.register(fastifyStatic, { root: webRoot });
  return app;
}

/** The whole history can be very large, so it is read and sent in blocks. */
async function* ballsJson(store: MatchStore, first: Ball[]): AsyncGenerator<string> {
  yield '{"balls":[';
  let block = first;
  let separator = '';
  while (block.length > 0) {
    yield separator + block.map((ball) => JSON.stringify(ball)).join(',');
    separator = ',';
    if (block.length < HISTORY_BLOCK) break;
    block = await store.getBalls(block[block.length - 1]!.seq, HISTORY_BLOCK);
  }
  yield ']}';
}
