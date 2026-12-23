import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ErrorResponse, MatchesResponse } from '../shared/types.js';
import { createLiveMatch } from './match.js';

export interface AppOptions {
  /** Secret: never log it or return it. */
  seed: string;
  /** Folder of the built web app. Tests leave it out. */
  webRoot?: string;
}

const errorBody = (code: string, message: string): ErrorResponse => ({ error: { code, message } });

export function buildApp({ seed, webRoot }: AppOptions): FastifyInstance {
  const app = Fastify({ logger: { level: 'warn' } });
  const match = createLiveMatch(seed);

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

  app.get('/api/matches', (): MatchesResponse => ({ matches: [match.current()] }));

  // TEMPORARY: remove in feature 3, when the timer replaces it.
  app.post('/api/dev/next-ball', (_request, reply) => {
    const next = match.nextBall();
    if (!next) return reply.code(409).send(errorBody('innings_over', 'The innings is over.'));
    return reply.send(next);
  });

  if (webRoot) app.register(fastifyStatic, { root: webRoot });
  return app;
}
