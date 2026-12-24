import type {
  Ball,
  BallsResponse,
  ErrorResponse,
  Match,
  MatchesResponse,
  NextBallResponse,
} from '../shared/types.js';

/** Its message can be shown to the user. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, method: 'GET' | 'POST'): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { method });
  } catch {
    throw new ApiError('network', 'Could not reach the server.');
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.ok && body !== null) return body as T;
  const error = (body as Partial<ErrorResponse> | null)?.error;
  throw new ApiError(error?.code ?? 'unknown', error?.message ?? 'The server had a problem.');
}

export async function getMatch(): Promise<Match> {
  const { matches } = await request<MatchesResponse>('/api/matches', 'GET');
  if (!matches[0]) throw new ApiError('no_match', 'There is no match to show.');
  return matches[0];
}

/** The last ball bowled, or null before the first one. */
export async function getLatestBall(match: Match): Promise<Ball | null> {
  if (match.lastSeq === 0) return null;
  const path = `/api/matches/${match.id}/balls?since=${match.lastSeq - 1}&limit=1`;
  return (await request<BallsResponse>(path, 'GET')).balls[0] ?? null;
}

export const bowlNextBall = () => request<NextBallResponse>('/api/dev/next-ball', 'POST');
