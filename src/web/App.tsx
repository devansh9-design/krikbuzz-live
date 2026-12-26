import { useEffect, useRef, useState } from 'react';
import type { Ball } from '../shared/types.js';
import { Account } from './Account.js';
import { Ask } from './Ask.js';
import { Chat } from './Chat.js';
import { Commentary } from './Commentary.js';
import { startCommentary, type CommentaryFeed } from './commentary-feed.js';
import { NO_CHAT, startChat, type ChatFeed } from './chat-feed.js';
import { startFeed, type FeedState, type FeedView } from './feed.js';
import { Predictions } from './Predictions.js';
import { startReplay, type Replay, type ReplayState } from './replay.js';
import { ReplayView } from './ReplayView.js';
import { NO_RESULTS, startResults, type Results } from './results.js';
import { BallNow, CurrentOver, Scoreboard } from './Score.js';

export function App() {
  const [{ view, connection, error }, setState] = useState<FeedState>({
    view: null,
    connection: null,
    error: null,
  });

  const [results, setResults] = useState(NO_RESULTS);
  const loader = useRef<Results | null>(null);
  const [chat, setChat] = useState(NO_CHAT);
  const chatFeed = useRef<ChatFeed | null>(null);
  const [lastBalls, setLastBalls] = useState<Ball[]>([]);
  const commentaryFeed = useRef<CommentaryFeed | null>(null);
  /** Null in the live view. The feed above runs in both, and never knows which one is shown. */
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const player = useRef<Replay | null>(null);
  const liveButton = useRef<HTMLButtonElement>(null);

  function openReplay(): void {
    if (player.current || !view) return;
    player.current = startReplay({ origin: window.location.origin, match: view.match, onChange: setReplay });
  }

  function closeReplay(): void {
    player.current?.stop();
    player.current = null;
    setReplay(null);
  }

  useEffect(() => {
    const { origin } = window.location;
    chatFeed.current = startChat({ origin, matchId: 'demo', onChange: setChat });
    commentaryFeed.current = startCommentary({ origin, matchId: 'demo', onChange: setLastBalls });
    let hasOpened = false;
    const feed = startFeed({
      origin,
      onChange: setState,
      onConnected() {
        if (loader.current) loader.current.reload();
        else loader.current = startResults({ origin, matchId: 'demo', onChange: setResults });
      },
      onOverEnd: () => loader.current?.reloadSoon(),
      onOpen() {
        chatFeed.current?.reload();
        // The first connection follows straight after loading the balls, so it has missed nothing.
        if (hasOpened) {
          commentaryFeed.current?.reload();
          player.current?.reloadLines();
        }
        hasOpened = true;
      },
      onChat: (message) => chatFeed.current?.add(message),
      onBalls(balls, isStart) {
        commentaryFeed.current?.add(balls, isStart);
        // Starting again means that the stored balls were restored, so a replay's may be gone.
        if (isStart) closeReplay();
        else player.current?.add(balls);
      },
      onCommentary(event) {
        commentaryFeed.current?.update(event);
        player.current?.update(event);
      },
    });
    return () => {
      feed.stop();
      loader.current?.stop();
      loader.current = null;
      chatFeed.current?.stop();
      chatFeed.current = null;
      commentaryFeed.current?.stop();
      commentaryFeed.current = null;
      closeReplay();
    };
  }, []);

  return (
    <main>
      <Account />
      <div className="labels">
        <p className="label">Simulated match</p>
        <p role="status" className={`connection ${connection ?? ''}`}>
          {connection === 'live' && 'Live'}
          {connection === 'reconnecting' && 'Reconnecting'}
        </p>
      </div>
      {view && (
        <div className="views" role="group" aria-label="View">
          <button ref={liveButton} type="button" aria-pressed={!replay} onClick={closeReplay}>
            Live
          </button>
          <button type="button" aria-pressed={replay !== null} onClick={openReplay}>
            Replay
          </button>
        </div>
      )}
      {view && replay && (
        <PinnedScore
          view={view}
          isLive={connection === 'live'}
          onBack={() => {
            closeReplay();
            // The button that was pressed is gone.
            liveButton.current?.focus();
          }}
        />
      )}
      {view && replay && player.current && (
        <ReplayView replay={replay} player={player.current} isCurrent={replay.startSeq === view.match.matchStartSeq} />
      )}
      {view && !replay && <Scoreboard match={view.match} />}
      {view && !replay && <BallNow title="Latest ball" ball={view.latest} match={view.match} isLive />}
      {view && !replay && view.over.length > 0 && <CurrentOver balls={view.over} />}
      {!replay && lastBalls.length > 0 && <Commentary balls={lastBalls} />}
      {!view && !error && <p role="status">Loading match…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {view && (
        <Predictions
          view={view}
          results={results}
          onSaved={(prediction) => loader.current?.add(prediction)}
          onRefused={() => loader.current?.reload()}
        />
      )}
      {view && <Ask matchId={view.match.id} />}
      {view && <Chat chat={chat} matchId={view.match.id} onSent={(message) => chatFeed.current?.add(message)} />}
      {view?.match.lastResult && !view.latest?.result && (
        <p className="previous">Previous match: {view.match.lastResult}</p>
      )}
      <footer className="previous">
        Simulation calibrated with data from <a href="https://cricsheet.org">Cricsheet</a>,{' '}
        <a href="https://opendatacommons.org/licenses/by/1-0/">ODC-By 1.0</a>
      </footer>
    </main>
  );
}

/** The live score during a replay. Not a live region, because it changes with every ball. */
function PinnedScore({ view: { match, latest }, isLive, onBack }: { view: FeedView; isLive: boolean; onBack: () => void }) {
  return (
    <section className="pinned" aria-label="Live score">
      <p>
        <span className={`connection ${isLive ? 'live' : 'reconnecting'}`}>{isLive ? 'Live' : 'Reconnecting'}</span>{' '}
        {latest?.result ? (
          `${latest.result}. The next match is starting.`
        ) : (
          <>
            {match.battingTeam}{' '}
            <strong>
              {match.score}/{match.wickets}
            </strong>{' '}
            ({match.overs}){match.target !== null && `, target ${match.target}`}
          </>
        )}
      </p>
      <button type="button" onClick={onBack}>
        Back to Live
      </button>
    </section>
  );
}
