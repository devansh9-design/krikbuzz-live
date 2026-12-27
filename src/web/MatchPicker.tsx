import { useEffect, useRef, useState } from 'react';
import type { FinishedMatch, InningsScore, Match } from '../shared/types.js';
import { getHistory } from './api.js';
import { RETRY_DELAYS_MS } from './feed.js';
import { createLoader } from './loader.js';
import { LoadError } from './LoadError.js';
import { RunsFor } from './Score.js';

/** The matches that Replay can play. The list loads when it is opened, and again after a match has finished. */
export function MatchPicker({ current, chosenSeq, isBusy, isShown, onCurrent, onFinished }: {
  /** The match being played live now. */
  current: Match;
  /** The first seq of the match in the replay. */
  chosenSeq: number;
  /** Another match is loading, so none can be chosen. */
  isBusy: boolean;
  /** Its view is on screen. */
  isShown: boolean;
  onCurrent(): void;
  onFinished(match: FinishedMatch): void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [found, setFound] = useState<{ forSeq: number; matches: FinishedMatch[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const loader = useRef<{ start(): void } | null>(null);
  const isWanted = isShown && isOpen && found?.forSeq !== current.matchStartSeq;

  useEffect(() => {
    if (!isWanted) return;
    const load = createLoader(
      RETRY_DELAYS_MS,
      () => getHistory(window.location.origin, current.id),
      (matches) => {
        setFound({ forSeq: current.matchStartSeq, matches });
        setError(null);
      },
      setError,
    );
    loader.current = load;
    load.start();
    return load.cancel;
  }, [isWanted, current.id, current.matchStartSeq]);

  function choose(open: () => void): void {
    if (isBusy) return;
    details.current!.open = false;
    // The button that was pressed is hidden with the list.
    details.current!.querySelector('summary')!.focus();
    open();
  }

  return (
    <details ref={details} className="picker" onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary>Choose a match</summary>
      <ul aria-label="Matches, newest first">
        <li>
          <button
            type="button"
            className="other"
            aria-current={chosenSeq === current.matchStartSeq ? 'true' : undefined}
            aria-disabled={isBusy}
            onClick={() => choose(onCurrent)}
          >
            <strong>Current match</strong>
            <span>
              {current.team1} v {current.team2}
            </span>
          </button>
        </li>
        {found?.matches.map((match) => (
          <li key={match.matchStartSeq}>
            <button
              type="button"
              className="other"
              aria-current={chosenSeq === match.matchStartSeq ? 'true' : undefined}
              aria-disabled={isBusy}
              onClick={() => choose(() => onFinished(match))}
            >
              <strong>{match.result}</strong>
              {match.innings.map((innings) => (
                <Innings key={innings.team} innings={innings} />
              ))}
              <span className="muted">
                {match.venue}, {endText(match.endedAt)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!found && !error && <p role="status">Loading finished matches…</p>}
      {found?.matches.length === 0 && <p>No match has finished yet.</p>}
      {error && <LoadError text={error} onRetry={() => loader.current?.start()} />}
    </details>
  );
}

function Innings({ innings: { team, score, wickets, overs } }: { innings: InningsScore }) {
  return (
    <span className="innings">
      <span>{team}</span>{' '}
      <span>
        <RunsFor runs={score} wickets={wickets} /> ({overs}
        <span className="hidden"> overs</span>)
      </span>
    </span>
  );
}

/** Such as "27 Dec, 12:38", in the visitor's own time. */
const endText = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
