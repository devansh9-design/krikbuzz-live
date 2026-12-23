import { useEffect, useState } from 'react';
import { isInningsOver } from '../shared/rules.js';
import type { Ball, Match } from '../shared/types.js';
import { ApiError, bowlNextBall, getMatch } from './api.js';

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

export function App() {
  const [match, setMatch] = useState<Match | null>(null);
  const [ball, setBall] = useState<Ball | null>(null);
  const [bowling, setBowling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getMatch().then(
      (loaded) => active && setMatch(loaded),
      (reason) => active && setError(`${messageOf(reason)} Refresh the page to try again.`),
    );
    return () => {
      active = false;
    };
  }, []);

  async function bowl() {
    setBowling(true);
    setError(null);
    try {
      const next = await bowlNextBall();
      setBall(next.ball);
      setMatch(next.match);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'innings_over') {
        // The innings ended in another tab, so fetch the final score.
        await getMatch().then(setMatch, (failure) => setError(messageOf(failure)));
      } else {
        setError(messageOf(reason));
      }
    } finally {
      setBowling(false);
    }
  }

  return (
    <main>
      <p className="label">Simulated match</p>
      {match && <Scoreboard match={match} />}
      {match && <LatestBall ball={ball} match={match} />}
      {!match && !error && <p role="status">Loading match…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {match && (
        <button type="button" onClick={bowl} disabled={bowling || isInningsOver(match)}>
          {bowling ? 'Bowling…' : 'Bowl next ball'}
        </button>
      )}
      {match && isInningsOver(match) && <p role="status">The innings is over.</p>}
    </main>
  );
}

function Scoreboard({ match }: { match: Match }) {
  return (
    <section aria-label="Score">
      <h1>
        {match.team1} <span className="versus">v</span> {match.team2}
      </h1>
      <p className="batting">{match.battingTeam} batting</p>
      <p className="score">
        {match.score}/{match.wickets}
      </p>
      <dl>
        <div>
          <dt>Overs</dt>
          <dd>{match.overs}</dd>
        </div>
        <div>
          <dt>Run rate</dt>
          <dd>{match.runRate.toFixed(2)}</dd>
        </div>
      </dl>
    </section>
  );
}

function LatestBall({ ball, match }: { ball: Ball | null; match: Match }) {
  // After a refresh, or a ball bowled in another tab, this page doesn't have the latest ball.
  const isLatest = ball !== null && ball.seq === match.lastSeq;
  return (
    <section className="latest" aria-live="polite">
      <h2>Latest ball</h2>
      {isLatest ? (
        <p>
          {/* The score's overs text, so the sixth legal ball reads 6.0 in both places. */}
          <strong>{match.overs}</strong> {ball.description}
        </p>
      ) : (
        <p>{match.lastSeq > 0 ? 'Not available on this page.' : 'No ball bowled yet.'}</p>
      )}
    </section>
  );
}
