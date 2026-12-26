import { useRef, useState, useSyncExternalStore } from 'react';
import { BUCKETS, openOver, type Bucket, type OpenOver } from '../shared/predictions.js';
import type { LeaderboardEntry, Match, Prediction } from '../shared/types.js';
import { messageOf, savePrediction } from './api.js';
import type { FeedView } from './feed.js';
import type { ResultsState } from './results.js';
import { getSession, getToken, getUserId, subscribe } from './session.js';

const INNINGS = { 1: '1st innings', 2: '2nd innings' } as const;

export function Predictions({ view, results, onSaved, onRefused }: {
  view: FeedView;
  results: ResultsState;
  onSaved(prediction: Prediction): void;
  onRefused(): void;
}) {
  const session = useSyncExternalStore(subscribe, getSession);
  const userId = useSyncExternalStore(subscribe, getUserId);
  return (
    <>
      {session ? (
        <>
          {/* A new login starts with a clean panel. */}
          <PredictPanel key={userId} view={view} results={results} onSaved={onSaved} onRefused={onRefused} />
          <MyPredictions results={results} />
        </>
      ) : (
        <section aria-labelledby="predict-title" className="panel">
          <h2 id="predict-title">Predict</h2>
          <p>Log in to predict the runs in the next over.</p>
        </section>
      )}
      <Leaderboard entries={results.leaderboard} error={results.leaderboardError} userId={userId} />
    </>
  );
}

/** The feed keeps a finished match on screen until the next one's details arrive. */
function openOverOf({ match, latest }: FeedView): OpenOver | null {
  const hasEnded = Boolean(latest?.result) && latest!.seq >= match.matchStartSeq;
  return hasEnded ? null : openOver(match);
}

const isSame = (a: OpenOver, b: OpenOver) => a.innings === b.innings && a.over === b.over;

/** Whether a message about this over is still worth reading: until the over after it starts. */
const isRecent = (match: Match, { innings, over }: OpenOver) =>
  match.currentInnings === innings && match.currentOver <= over;

function PredictPanel({ view, results, onSaved, onRefused }: {
  view: FeedView;
  results: ResultsState;
  onSaved(prediction: Prediction): void;
  onRefused(): void;
}) {
  const [sending, setSending] = useState<Bucket | null>(null);
  const [problem, setProblem] = useState<(OpenOver & { text: string }) | null>(null);
  const area = useRef<HTMLElement>(null);
  const { match } = view;
  const open = openOverOf(view);
  const { mine, mineError } = results;
  const pick = open && mine?.predictions.find(
    (each) => each.matchStartSeq === match.matchStartSeq && isSame(each, open),
  );

  async function submit(bucket: Bucket) {
    if (sending || !open) return;
    const token = getToken();
    setSending(bucket);
    setProblem(null);
    try {
      const saved = await savePrediction(window.location.origin, match.id, { ...open, bucket });
      // Someone else may have logged in meanwhile.
      if (token !== getToken()) return;
      onSaved(saved);
      // The button just used disappears, so keyboard and screen-reader users are moved here.
      area.current?.focus();
    } catch (error) {
      setProblem({ ...open, text: messageOf(error) });
      // Another tab may have predicted this over, or the reply to this one may have been lost.
      onRefused();
    } finally {
      setSending(null);
    }
  }

  return (
    <section ref={area} aria-labelledby="predict-title" className="panel" tabIndex={-1}>
      <h2 id="predict-title">Predict{open && `: over ${open.over}`}</h2>
      {!open && <p>No over is open. The next one opens when a new innings starts.</p>}
      {open && !pick && !mine && !mineError && <p role="status">Loading your predictions…</p>}
      {open && !pick && (mine || mineError) && (
        <>
          <p id="predict-help">How many runs in over {open.over}, extras included?</p>
          <div className="buckets" role="group" aria-describedby="predict-help" aria-busy={sending !== null}>
            {BUCKETS.map((bucket) => (
              <button
                key={bucket}
                type="button"
                aria-label={`${bucket} runs in over ${open.over}`}
                aria-disabled={sending !== null}
                onClick={() => void submit(bucket)}
              >
                {sending === bucket ? 'Sending…' : bucket}
              </button>
            ))}
          </div>
        </>
      )}
      <p role="status">
        {pick && (
          <>
            Your pick for over {pick.over}: <strong>{pick.bucket}</strong> runs
          </>
        )}
      </p>
      {problem && isRecent(match, problem) && (
        <p className="error" role="alert">
          Over {problem.over}: {problem.text}
        </p>
      )}
    </section>
  );
}

function MyPredictions({ results: { mine, mineError } }: { results: ResultsState }) {
  const current = mine?.predictions.filter((each) => each.matchStartSeq === mine.currentMatchStartSeq);
  const previous = mine?.predictions.filter((each) => each.matchStartSeq !== mine.currentMatchStartSeq);
  return (
    <section aria-labelledby="mine-title" className="panel">
      <h2 id="mine-title">My predictions</h2>
      {!mine && !mineError && <p role="status">Loading…</p>}
      {mineError && <p className="error" role="alert">{mineError}</p>}
      {current && previous && (
        <>
          <h3>This match</h3>
          <PredictionList predictions={current} />
          <h3>Previous match</h3>
          <PredictionList predictions={previous} />
        </>
      )}
    </section>
  );
}

function PredictionList({ predictions }: { predictions: Prediction[] }) {
  if (predictions.length === 0) return <p>No predictions.</p>;
  return (
    <ul className="predictions">
      {predictions.map((each) => (
        <li key={each.id}>
          <span>
            Over {each.over}: {each.bucket}, <strong>{outcomeOf(each)}</strong>
          </span>
          <span className="muted">{INNINGS[each.innings]}</span>
        </li>
      ))}
    </ul>
  );
}

function outcomeOf({ status, points }: Prediction): string {
  if (status === 'pending') return 'waiting';
  return status === 'void' ? 'void, over not bowled' : `+${points}`;
}

function Leaderboard({ entries, error, userId }: {
  entries: LeaderboardEntry[] | null;
  error: string | null;
  userId: string | null;
}) {
  return (
    <section aria-labelledby="leaderboard-title" className="panel">
      <h2 id="leaderboard-title">Leaderboard</h2>
      {!entries && !error && <p role="status">Loading leaderboard…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {entries?.length === 0 && <p>No points yet. The first scored prediction starts the table.</p>}
      {entries && entries.length > 0 && (
        // It scrolls when long, so it must be reachable by keyboard.
        <div className="table" role="region" aria-labelledby="leaderboard-title" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Name</th>
                <th scope="col">Points</th>
                <th scope="col">Exact</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.userId} className={entry.userId === userId ? 'own' : undefined}>
                  <td>{entry.rank}</td>
                  <th scope="row">
                    {entry.name}
                    {entry.userId === userId && ' (you)'}
                  </th>
                  <td>{entry.points}</td>
                  <td>{entry.correctPredictions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
