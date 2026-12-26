// The match, the ball and the over, as both the Live view and a replay show them.

import type { ReactNode } from 'react';
import { oversAfter } from '../shared/rules.js';
import type { ScoreFields } from '../shared/scoreboard.js';
import type { Ball, Match } from '../shared/types.js';

/** What both views know. The balls of an earlier match don't say where it was played. */
type Score = ScoreFields & Pick<Match, 'team1' | 'team2' | 'battingTeam'> & { venue?: string | null };

/** The Live view leaves the score out, because it is pinned above. */
export function Scoreboard({ match, withScore }: { match: Score; withScore: boolean }) {
  return (
    <section aria-label="Match" className="match">
      <h3>
        {match.team1} <span className="versus">v</span> {match.team2}
      </h3>
      {match.venue && <p className="venue">{match.venue}</p>}
      <p className="batting">
        {match.battingTeam} batting, {match.currentInnings === 1 ? 'first' : 'second'} innings
      </p>
      {withScore && (
        <p className="score">
          {match.score}/{match.wickets}
        </p>
      )}
      <dl>
        <Figure label="Overs" value={match.overs} />
        <Figure
          label={
            <>
              <span aria-hidden="true">CRR</span>
              <span className="hidden">Current run rate</span>
            </>
          }
          value={match.runRate.toFixed(2)}
        />
        {match.target !== null && <Figure label="Target" value={match.target} />}
      </dl>
    </section>
  );
}

export function Figure({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Not a live region: announcement.ts decides what is worth interrupting for. */
export function BallNow({ title, ball, match, isLive }: { title: string; ball: Ball | null; match: Score; isLive: boolean }) {
  return (
    <section aria-label={title} className="latest">
      <h3>{title}</h3>
      {ball ? (
        <p>
          <strong>{oversAfter(ball)}</strong> {ball.description}
        </p>
      ) : (
        <p>No ball bowled yet. The first one will appear here.</p>
      )}
      {ball && <Change ball={ball} match={match} isLive={isLive} />}
    </section>
  );
}

/** Explains why the score has gone back to 0/0. */
function Change({ ball, match, isLive }: { ball: Ball; match: Score; isLive: boolean }) {
  if (ball.result) {
    return (
      <p className="change">
        <strong>{ball.result}.</strong> {isLive && 'The next match is starting.'}
      </p>
    );
  }
  if (ball.innings < match.currentInnings) {
    return (
      <p className="change">
        <strong>End of the first innings.</strong> {match.battingTeam} are chasing {match.target}.
      </p>
    );
  }
  return null;
}

export function CurrentOver({ balls }: { balls: Ball[] }) {
  return (
    <section aria-label={`Over ${balls[0]!.over}`}>
      <h3>Over {balls[0]!.over}</h3>
      <BallMarks balls={balls} />
    </section>
  );
}

export function BallMarks({ balls }: { balls: readonly Ball[] }) {
  return (
    <ol className="over">
      {balls.map((ball) => (
        <li key={ball.seq} className={ball.wicket ? 'wicket' : undefined}>
          <span aria-hidden="true">{shortText(ball)}</span>
          <span className="hidden">{ball.description}</span>
        </li>
      ))}
    </ol>
  );
}

/** As on a scorecard: 4, W, wd, nb, 2b, 1lb. */
function shortText({ wicket, extrasType, extras, batterRuns }: Ball): string {
  if (wicket) return 'W';
  if (extrasType === 'wide') return 'wd';
  if (extrasType === 'no_ball') return 'nb';
  if (extrasType === 'bye') return `${extras}b`;
  if (extrasType === 'leg_bye') return `${extras}lb`;
  return String(batterRuns);
}
