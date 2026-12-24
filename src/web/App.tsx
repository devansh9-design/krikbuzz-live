import { useEffect, useState } from 'react';
import { oversAfter } from '../shared/rules.js';
import type { Ball, Match } from '../shared/types.js';
import { ApiError, bowlNextBall, getLatestBall, getMatch } from './api.js';

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

interface View {
  match: Match;
  ball: Ball | null;
}

async function loadView(): Promise<View> {
  const match = await getMatch();
  return { match, ball: await getLatestBall(match) };
}

export function App() {
  const [view, setView] = useState<View | null>(null);
  const [bowling, setBowling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadView().then(
      (loaded) => active && setView(loaded),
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
      setView(await bowlNextBall());
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBowling(false);
    }
  }

  return (
    <main>
      <p className="label">Simulated match</p>
      {view && <Scoreboard match={view.match} />}
      {view && <LatestBall {...view} />}
      {!view && !error && <p role="status">Loading match…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {view && (
        <button type="button" onClick={bowl} disabled={bowling}>
          {bowling ? 'Bowling…' : 'Bowl next ball'}
        </button>
      )}
      {view?.match.lastResult && (
        <p className="previous">Previous match: {view.match.lastResult}</p>
      )}
    </main>
  );
}

function Scoreboard({ match }: { match: Match }) {
  return (
    <section aria-label="Score">
      <h1>
        {match.team1} <span className="versus">v</span> {match.team2}
      </h1>
      <p className="venue">{match.venue}</p>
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

function LatestBall({ ball, match }: View) {
  return (
    <section className="latest" aria-live="polite">
      <h2>Latest ball</h2>
      {ball ? (
        <p>
          <strong>{oversAfter(ball)}</strong> {ball.description}
        </p>
      ) : (
        <p>No ball bowled yet.</p>
      )}
      {ball && <Change ball={ball} match={match} />}
    </section>
  );
}

/** Explains why the score has gone back to 0/0. */
function Change({ ball, match }: { ball: Ball; match: Match }) {
  if (ball.result) {
    return (
      <p className="change">
        <strong>{ball.result}.</strong> The next match is ready.
      </p>
    );
  }
  if (ball.seq >= match.matchStartSeq && ball.innings < match.currentInnings) {
    return (
      <p className="change">
        <strong>End of the first innings.</strong> {match.battingTeam} are chasing {match.target}.
      </p>
    );
  }
  return null;
}
