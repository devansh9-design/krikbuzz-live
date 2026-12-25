import type {
  AuthResponse, Ball, BallsResponse, ErrorResponse, Match, MatchesResponse,
} from '../shared/types.js';
import { clearSession } from './session.js';

/** Its message can be shown to the user. */
class ApiError extends Error {}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

/** Sends a GET, or a POST if there is something to send. */
async function request<T>(origin: string, path: string, data?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      new URL(path, origin),
      data && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      },
    );
  } catch {
    throw new ApiError('Could not reach the server.');
  }
  // The server doesn't accept the stored login, or there was none to lose.
  if (response.status === 401) clearSession();
  const body: unknown = await response.json().catch(() => null);
  if (response.ok && body !== null) return body as T;
  const error = (body as Partial<ErrorResponse> | null)?.error;
  throw new ApiError(error?.message ?? 'The server had a problem.');
}

export async function getMatch(origin: string): Promise<Match> {
  const { matches } = await request<MatchesResponse>(origin, '/api/matches');
  if (!matches[0]) throw new ApiError('There is no match to show.');
  return matches[0];
}

export async function getBallsAfter(origin: string, id: string, since: number): Promise<Ball[]> {
  return (await request<BallsResponse>(origin, `/api/matches/${id}/balls?since=${since}`)).balls;
}

export const signUp = (origin: string, details: { email: string; password: string; name: string }) =>
  request<AuthResponse>(origin, '/api/auth/signup', details);

export const logIn = (origin: string, details: { email: string; password: string }) =>
  request<AuthResponse>(origin, '/api/auth/login', details);
