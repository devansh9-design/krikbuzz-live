// Shared by the server, the web app and the tests. Field meanings: SPEC 3.4.

export type ExtrasType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type DismissalKind = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';

export interface Dismissal {
  kind: DismissalKind;
  playerOut: string;
  fielder: string | null;
}

export interface Ball {
  type: 'ball';
  seq: number;
  innings: 1 | 2;
  /** Starts at 1. */
  over: number;
  /** 1 to 6. A wide or no-ball shares its number with the delivery that follows. */
  ball: number;
  /** batterRuns + extras. */
  runs: number;
  batterRuns: number;
  extras: number;
  extrasType: ExtrasType | null;
  legalBall: boolean;
  freeHit: boolean;
  wicket: boolean;
  dismissal: Dismissal | null;
  battingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  description: string;
  commentary: string | null;
  commentarySource: 'ai' | 'fallback' | null;
  result: string | null;
  /** ISO 8601, UTC. */
  emittedAt: string;
}

export type MatchId = 'demo' | 'sandbox';

/** Before its first match, sandbox has no teams or venue, so those are null. */
export interface Match {
  id: MatchId;
  team1: string | null;
  team2: string | null;
  status: 'live' | 'idle' | 'completed';
  venue: string | null;
  currentInnings: 1 | 2;
  /** The last over that has started; 0 before the first ball. */
  currentOver: number;
  score: number;
  wickets: number;
  legalBalls: number;
  /** Two decimals; 0 before a legal ball. */
  runRate: number;
  target: number | null;
  battingTeam: string | null;
  mode: 'simulation';
  lastSeq: number;
  matchStartSeq: number;
  lastResult: string | null;
  /** Cricket text built from legalBalls: 75 is "12.3". */
  overs: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface AuthResponse {
  token: string;
  user: User;
}

export const SCENARIOS = ['standard', 'extras', 'all_out', 'tie'] as const;
export type Scenario = (typeof SCENARIOS)[number];

export interface SimulateResponse {
  status: 'started' | 'already_running';
  matchId: MatchId;
}

export interface MatchesResponse {
  matches: Match[];
}

export interface BallsResponse {
  balls: Ball[];
}

export interface ErrorResponse {
  error: { code: string; message: string };
}
