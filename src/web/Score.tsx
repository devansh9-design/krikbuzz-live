// The score, the ball and the over, as both the live view and a replay show them.

import { oversAfter } from '../shared/rules.js';
import type { ScoreFields } from '../shared/scoreboard.js';
import type { Ball, Match } from '../shared/types.js';

/** What both views know. The balls of an earlier match don't say where it was played. */
type Score = ScoreFields & Pick<Match, 'team1' | 'team2' | 'battingTeam'> & { venue?: string | null };

export function Scoreboard({ match }: { match: Score }) {
  return (
    <section aria-label="Score">
      <h1>
        {match.team1} <span className="versus">v</span> {match.team2}
      </h1>
      {match.venue && <p className="venue">{match.venue}</p>}
      <p className="batting">
        {match.battingTeam} batting, {match.currentInnings === 1 ? 'first' : 'second'} innings
      </p>
      <p className="score">
        {match.score}/{match.wickets}
      </p>
      <dl>
        <Figure label="Overs" value={match.overs} />
        <Figure label="Run rate" value={match.runRate.toFixed(2)} />
        {match.target !== null && <Figure label="Target" value={match.target} />}
      </dl>
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Its text is announced only if it is live: a replay plays up to four balls a second. */
export function BallNow({ title, ball, match, isLive }: { title: string; ball: Ball | null; match: Score; isLive: boolean }) {
  return (
    <section className="latest" aria-live={isLive ? 'polite' : undefined}>
      <h2>{title}</h2>
      {ball ? (
        <p>
          <strong>{oversAfter(ball)}</strong> {ball.description}
        </p>
      ) : (
        <p>No ball bowled yet.</p>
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
      <h2>Over {balls[0]!.over}</h2>
      <ol className="over">
        {balls.map((ball) => (
          <li key={ball.seq} className={ball.wicket ? 'wicket' : undefined}>
            <span aria-hidden="true">{shortText(ball)}</span>
            <span className="hidden">{ball.description}</span>
          </li>
        ))}
      </ol>
    </section>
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
