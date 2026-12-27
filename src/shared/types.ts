// Shared by the server, the web app and the tests. Field meanings: SPEC 3.4.

import type { Bucket } from './predictions.js';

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

export interface InningsScore {
  team: string;
  score: number;
  wickets: number;
  overs: string;
}

/** A match that has its result. */
export interface FinishedMatch {
  matchStartSeq: number;
  /** Its last ball, so that a replay can load this match's balls and no others. */
  lastSeq: number;
  team1: string;
  team2: string;
  /** The side that batted first, then the other. */
  innings: [InningsScore, InningsScore];
  result: string;
  venue: string;
  /** ISO 8601, UTC. */
  endedAt: string;
}

export interface MatchHistoryResponse {
  /** The last 20, newest first. */
  matches: FinishedMatch[];
}

export interface BallsResponse {
  balls: Ball[];
}

export interface Prediction {
  id: string;
  matchId: MatchId;
  /** The seq of the match's first ball, which identifies the match. */
  matchStartSeq: number;
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
  /** "void" if the innings ended before the over began. */
  status: 'pending' | 'scored' | 'void';
  /** Null while pending. */
  points: number | null;
  createdAt: string;
}

export interface PredictionsResponse {
  currentMatchStartSeq: number;
  /** The caller's own, newest first. */
  predictions: Prediction[];
}

export interface LeaderboardEntry {
  /** Full ties share a rank: 1, 1, 3. */
  rank: number;
  userId: string;
  name: string;
  points: number;
  /** Exact predictions only. */
  correctPredictions: number;
}

export interface LeaderboardResponse {
  matchId: MatchId;
  leaderboard: LeaderboardEntry[];
}

/** Sent over the WebSocket right after an over's last ball. It has no seq. */
export interface OverResult {
  type: 'over_result';
  innings: 1 | 2;
  over: number;
  /** Every run in the over, extras included. */
  runs: number;
  bucket: Bucket;
}

export interface ChatMessage {
  /** Increases with each message, so it gives their order. */
  id: number;
  matchId: MatchId;
  userId: string;
  userName: string;
  /** Plain text, never HTML. */
  text: string;
  createdAt: string;
}

export interface ChatResponse {
  /** The last 50, oldest first. */
  messages: ChatMessage[];
}

/** Sent over the WebSocket. It has no seq. */
export interface ChatEvent {
  type: 'chat';
  message: ChatMessage;
}

/**
 * Sent over the WebSocket when a ball that was already sent gets its line, or a better one. Its
 * seq is that ball's, so it says nothing about which ball comes next.
 */
export interface CommentaryEvent {
  type: 'commentary';
  seq: number;
  commentary: string;
  commentarySource: 'ai' | 'fallback';
}

export interface AskResponse {
  answer: string;
  /** Who worked out what was asked. The numbers always come from the stored balls. */
  answerSource: 'ai' | 'fallback';
  /** The question can't be answered, and `answer` says why. */
  refused: boolean;
  /** The last ball the answer includes; 0 before the first. */
  asOfSeq: number;
}

export interface ErrorResponse {
  error: { code: string; message: string };
}
