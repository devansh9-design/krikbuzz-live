import type { Bucket, OpenOver } from '../shared/predictions.js';
import type {
  AskResponse, AuthResponse, Ball, BallsResponse, ChatMessage, ChatResponse, ErrorResponse, FinishedMatch, LeaderboardEntry, LeaderboardResponse, Match,
  MatchesResponse, MatchHistoryResponse, Prediction, PredictionsResponse,
} from '../shared/types.js';
import { clearSession, getToken } from './session.js';

/** Its message can be shown to the user. */
class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

/** The server's error code (SPEC 3.3), or null if it gave none. */
export const codeOf = (error: unknown): string | null => (error instanceof ApiError ? error.code : null);

/** How long the server asks to wait after "rate_limited". */
export const retryAfterOf = (error: unknown): number | null =>
  error instanceof ApiError ? error.retryAfterSeconds : null;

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
  const retryAfter = Number(response.headers.get('Retry-After'));
  throw new ApiError(error?.message ?? 'The server had a problem.', error?.code, retryAfter > 0 ? retryAfter : null);
}

export async function getMatch(origin: string): Promise<Match> {
  const { matches } = await request<MatchesResponse>(origin, '/api/matches');
  if (!matches[0]) throw new ApiError('There is no match to show.');
  return matches[0];
}

/** All of them, unless there is a limit. */
export async function getBallsAfter(origin: string, id: string, since: number, limit?: number): Promise<Ball[]> {
  const most = limit === undefined ? '' : `&limit=${limit}`;
  return (await request<BallsResponse>(origin, `/api/matches/${id}/balls?since=${since}${most}`)).balls;
}

/** The last 20 finished matches, newest first. */
export async function getHistory(origin: string, id: string): Promise<FinishedMatch[]> {
  return (await request<MatchHistoryResponse>(origin, `/api/matches/${id}/history`)).matches;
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

/** The top 20, and this fan's own row if it is further down. */
export async function getLeaderboard(origin: string, id: string, userId: string | null): Promise<LeaderboardEntry[]> {
  const own = userId === null ? '' : `&userId=${userId}`;
  return (await request<LeaderboardResponse>(origin, `/api/matches/${id}/leaderboard?limit=20${own}`)).leaderboard;
}

export const sendChat = (origin: string, id: string, text: string) =>
  request<ChatMessage>(origin, `/api/matches/${id}/chat`, { data: { text }, withLogin: true });

export async function getChat(origin: string, id: string): Promise<ChatMessage[]> {
  return (await request<ChatResponse>(origin, `/api/matches/${id}/chat`)).messages;
}

export const askMatch = (origin: string, id: string, question: string) =>
  request<AskResponse>(origin, `/api/matches/${id}/ask`, { data: { question }, withLogin: true });
