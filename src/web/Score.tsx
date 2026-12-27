// The match as an old manual scoreboard shows it. The Live view and a replay share all of it.

import { useMemo, type ReactNode } from 'react';
import { BALLS_PER_OVER, oversAfter, OVERS_PER_INNINGS } from '../shared/rules.js';
import type { ScoreFields } from '../shared/scoreboard.js';
import { scorecardOf } from '../shared/scorecard.js';
import type { Ball, Match } from '../shared/types.js';
import { PlayerName } from './PlayerPanel.js';
import { rate } from './Scorecard.js';
import { summaryOf, type CurrentBatter, type MatchSummary } from './summary-of.js';

/** What both views know. The balls of an earlier match don't say where it was played. */
export type Score = ScoreFields & Pick<Match, 'team1' | 'team2' | 'battingTeam'> & { venue?: string | null };

export interface Figures {
  summary: MatchSummary<Ball> | null;
  /** Of the current innings. */
  extras: number;
}

export const useFigures = (balls: readonly Ball[], innings: 1 | 2): Figures =>
  useMemo(() => ({
    summary: summaryOf(balls),
    extras: scorecardOf(balls).find((card) => card.innings === innings)?.extras.total ?? 0,
  }), [balls, innings]);

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** "131/1" on screen, and "131 for 1" for a screen reader. */
export function RunsFor({ runs, wickets }: { runs: number; wickets: number }) {
  return (
    <>
      <span aria-hidden="true">
        {runs}/{wickets}
      </span>
      <span className="hidden">
        {runs} for {wickets}
      </span>
    </>
  );
}

/** Not a live region: announcement.ts decides what is worth interrupting for. */
export function Board({ match, figures: { summary, extras }, latest, isLive }: {
  match: Score;
  figures: Figures;
  latest: Ball | null;
  isLive: boolean;
}) {
  const { score, wickets, overs, target, currentInnings } = match;
  const message = messageOf(match, latest, isLive);
  return (
    <section aria-label="Scoreboard" className="board">
      <div className="side">
        <h3>{match.battingTeam}</h3>
        <p>batting {currentInnings === 1 ? 'first' : 'second'}</p>
      </div>
      <p className="hidden">
        {score} for {wickets} after {overs} overs
      </p>
      <MainTiles total={String(score)} wickets={String(wickets)} overs={overs} />
      <Batters batters={summary?.batters ?? []} />
      <dl className="tiles four">
        {target === null ? (
          <>
            <Figure label="Extras" value={extras} />
            <Figure label="Balls left" value={OVERS_PER_INNINGS * BALLS_PER_OVER - match.legalBalls} isKey />
            <Figure label="Partnership" value={summary?.partnership?.runs} />
          </>
        ) : (
          <>
            <Figure label="Target" value={target} />
            <Figure label="To win" value={summary?.chase?.runs} isKey />
            <Figure label="Balls left" value={summary?.chase?.balls} isKey />
          </>
        )}
        <Figure label="Last out" value={summary?.lastWicket?.runs} />
      </dl>
      {message && <p className="message">{message}</p>}
    </section>
  );
}

/** The board before there is a match to show, with `children` in place of the players. */
export function BlankBoard({ children }: { children: ReactNode }) {
  return (
    <div className="board">
      <MainTiles total="" wickets="" overs="" />
      {children}
    </div>
  );
}

/** Only for the eye: what they say together is written out beside them. */
function MainTiles({ total, wickets, overs }: { total: string; wickets: string; overs: string }) {
  return (
    <div className="tiles main" aria-hidden="true">
      <p>Total</p>
      <p>Wickets</p>
      <p>Overs</p>
      <div className="digits">
        {/* Blank tiles in front, so that nothing moves when the score gets longer. */}
        {[...total.padStart(3)].map((digit, index) => (
          <span key={index} className="tile">
            {digit}
          </span>
        ))}
      </div>
      <span className="tile">{wickets}</span>
      <span className="tile overs">{overs}</span>
    </div>
  );
}

/** Always two rows of two lines, so that neither a wicket nor a change of strike moves what is below. */
function Batters({ batters }: { batters: readonly CurrentBatter[] }) {
  return (
    <ul className="batters">
      {batters.map(({ line, facesNext }) => (
        <li key={line?.player ?? 'new'}>
          <span className="player">{line ? <PlayerName name={line.player} /> : 'New batter'}</span>{' '}
          {line && <span className="faced">{count(line.balls, 'ball')}</span>}
          <span className="tile">
            {line && (
              <>
                {line.runs}
                <span className="hidden"> {line.runs === 1 ? 'run' : 'runs'}</span>
              </>
            )}
          </span>{' '}
          <span className="more">
            {facesNext && <span className="strike">on strike</span>}{' '}
            {line && (
              <span>
                {count(line.fours, 'four')}, {line.sixes} {line.sixes === 1 ? 'six' : 'sixes'},{' '}
                <span aria-hidden="true">SR</span>
                <span className="hidden">strike rate</span> {rate(line.strikeRate)}
              </span>
            )}
          </span>
        </li>
      ))}
      {Array.from({ length: 2 - batters.length }, (_, index) => (
        <li key={index} aria-hidden="true">
          <span className="player" />
          <span className="tile" />
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, value, isKey = false }: { label: string; value: number | undefined; isKey?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={isKey ? 'tile key' : 'tile'}>
        {value ?? (
          <>
            <span aria-hidden="true">-</span>
            <span className="hidden">none</span>
          </>
        )}
      </dd>
    </div>
  );
}

/** Also explains why the score has gone back to 0 for 0. */
function messageOf(match: Score, latest: Ball | null, isLive: boolean): string | null {
  if (!latest) return 'No ball bowled yet. The first one will appear here.';
  if (latest.result) return `${latest.result}.${isLive ? ' The next match is starting.' : ''}`;
  return latest.innings < match.currentInnings ? `End of the first innings. ${match.battingTeam} bat next.` : null;
}

/** In the first innings, the board already has the partnership's runs. */
export function Rates({ match, figures: { summary } }: { match: Score; figures: Figures }) {
  const { partnership, chase } = summary ?? {};
  return (
    <p className="rates">
      <span>
        <span aria-hidden="true">Rate</span>
        <span className="hidden">Run rate</span> <strong>{match.runRate.toFixed(2)}</strong>
      </span>{' '}
      {chase && (
        <span>
          <span aria-hidden="true">Needs</span>
          <span className="hidden">Required rate</span> <strong>{chase.requiredRate.toFixed(2)}</strong>
        </span>
      )}{' '}
      {partnership && (
        <span>
          {match.target === null ? (
            <>
              Partnership off <strong>{partnership.balls}</strong> {partnership.balls === 1 ? 'ball' : 'balls'}
            </>
          ) : (
            <>
              Partnership <strong>{partnership.runs}</strong> ({partnership.balls}
              <span className="hidden"> {partnership.balls === 1 ? 'ball' : 'balls'}</span>)
            </>
          )}
        </span>
      )}
    </p>
  );
}

/** The latest ball's over, with an empty place for each ball still to come. */
export function CurrentOver({ balls, match }: { balls: readonly Ball[]; match: Score }) {
  const last = balls.at(-1);
  const isOver = last !== undefined && (last.result !== null || last.innings < match.currentInnings);
  const left = isOver ? 0 : BALLS_PER_OVER - balls.filter((ball) => ball.legalBall).length;
  const title = last ? `Over ${last.over}, ${last.bowler}` : 'Over 1';
  return (
    <section aria-label={title} className="this-over">
      <h3>
        {last ? (
          <>
            Over {last.over}, <PlayerName key={last.bowler} name={last.bowler} />
          </>
        ) : (
          title
        )}
      </h3>
      <BallMarks balls={balls} left={left} />
    </section>
  );
}

export function BallMarks({ balls, left = 0 }: { balls: readonly Ball[]; left?: number }) {
  return (
    <ol className="over">
      {balls.map((ball) => (
        <li key={ball.seq} className={kindOf(ball)}>
          <span aria-hidden="true">{shortText(ball)}</span>
          <span className="hidden">{ball.description}</span>
        </li>
      ))}
      {Array.from({ length: left }, (_, index) => (
        <li key={index} className="to-come" aria-hidden="true" />
      ))}
    </ol>
  );
}

function kindOf({ wicket, batterRuns }: Ball): string | undefined {
  if (wicket) return 'wicket';
  if (batterRuns === 6) return 'six';
  return batterRuns === 4 ? 'boundary' : undefined;
}

/** As on a scorecard: 4, W, wd, nb, 2b, 1lb. The tiles' font has only capitals. */
function shortText({ wicket, extrasType, extras, batterRuns }: Ball): string {
  if (wicket) return 'W';
  if (extrasType === 'wide') return 'wd';
  if (extrasType === 'no_ball') return 'nb';
  if (extrasType === 'bye') return `${extras}b`;
  if (extrasType === 'leg_bye') return `${extras}lb`;
  return String(batterRuns);
}

/** Offline, where there is no commentary. */
export function SavedBall({ ball }: { ball: Ball }) {
  return (
    <section aria-labelledby="saved-ball" className="latest">
      <h3 id="saved-ball">Last saved ball</h3>
      <p>
        <strong>{oversAfter(ball)}</strong> {ball.description}
      </p>
    </section>
  );
}
