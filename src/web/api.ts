import type { Ball, BallsResponse, ErrorResponse, Match, MatchesResponse } from '../shared/types.js';

/** Its message can be shown to the user. */
class ApiError extends Error {}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

async function get<T>(origin: string, path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, origin));
  } catch {
    throw new ApiError('Could not reach the server.');
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok && body !== null) return body as T;
  const error = (body as Partial<ErrorResponse> | null)?.error;
  throw new ApiError(error?.message ?? 'The server had a problem.');
}

export async function getMatch(origin: string): Promise<Match> {
  const { matches } = await get<MatchesResponse>(origin, '/api/matches');
  if (!matches[0]) throw new ApiError('There is no match to show.');
  return matches[0];
}

export async function getBallsAfter(origin: string, id: string, since: number): Promise<Ball[]> {
  return (await get<BallsResponse>(origin, `/api/matches/${id}/balls?since=${since}`)).balls;
}
