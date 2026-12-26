import type { Bucket, OpenOver } from '../shared/predictions.js';
import type {
  AuthResponse, Ball, BallsResponse, ErrorResponse, LeaderboardEntry, LeaderboardResponse, Match,
  MatchesResponse, Prediction, PredictionsResponse,
} from '../shared/types.js';
import { clearSession, getToken } from './session.js';

/** Its message can be shown to the user. */
class ApiError extends Error {}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

interface RequestOptions {
  /** Makes it a POST. */
  data?: object;
  /** Sends the token. Requests that don't need a login never carry it. */
  withLogin?: boolean;
}

async function request<T>(
  origin: string,
  path: string,
  { data, withLogin = false }: RequestOptions = {},
): Promise<T> {
  const token = withLogin ? getToken() : null;
  let response: Response;
  try {
    response = await fetch(new URL(path, origin), {
      method: data ? 'POST' : 'GET',
      headers: {
        ...(data && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: data && JSON.stringify(data),
    });
  } catch {
    throw new ApiError('Could not reach the server.');
  }
  // The server doesn't accept the stored login, or there was none to lose. A login made since
  // this request was sent is kept.
  if (response.status === 401 && (token === null || token === getToken())) clearSession();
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
  request<AuthResponse>(origin, '/api/auth/signup', { data: details });

export const logIn = (origin: string, details: { email: string; password: string }) =>
  request<AuthResponse>(origin, '/api/auth/login', { data: details });

export const savePrediction = (origin: string, id: string, pick: OpenOver & { bucket: Bucket }) =>
  request<Prediction>(origin, `/api/matches/${id}/predictions`, { data: pick, withLogin: true });

/** The logged-in fan's own, for the current match and the one before it. */
export const getPredictions = (origin: string, id: string) =>
  request<PredictionsResponse>(origin, `/api/matches/${id}/predictions`, { withLogin: true });

export async function getLeaderboard(origin: string, id: string): Promise<LeaderboardEntry[]> {
  return (await request<LeaderboardResponse>(origin, `/api/matches/${id}/leaderboard`)).leaderboard;
}
