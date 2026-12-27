import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Ball } from '../shared/types.js';
import { Account } from './Account.js';
import { Ask } from './Ask.js';
import { Chat } from './Chat.js';
import { startCommentary, type CommentaryFeed } from './commentary-feed.js';
import { NO_CHAT, startChat, type ChatFeed } from './chat-feed.js';
import { startFeed, type Feed, type FeedState, type FeedView } from './feed.js';
import { LoadError } from './LoadError.js';
import { LiveView } from './LiveView.js';
import { Pinned } from './Pinned.js';
import { Predictions, PredictStrip } from './Predictions.js';
import { useDeviceOnline, useOffline } from './connection.js';
import { startReplay, type Replay, type ReplayState } from './replay.js';
import { ReplayView } from './ReplayView.js';
import { NO_RESULTS, startResults, type Results } from './results.js';
import { BlankBoard } from './Score.js';
import { NOTHING_SAVED, startSaved, viewOfSaved, type Saved } from './saved.js';
import { Scorecards, type Choice } from './Scorecard.js';
import { useView, VIEWS, type ViewId } from './views.js';
import { WhoFor } from './WhoFor.js';

/** A saved match can stand in for the live one here. The other views need a connection. */
const WORKS_OFFLINE: readonly ViewId[] = ['live', 'scorecard'];

const TITLES: Record<ViewId, string> = {
  live: 'Live', replay: 'Replay', scorecard: 'Scorecard', predict: 'Predict', chat: 'Chat', ask: 'Ask the match',
};

/** The feeds start here, above the views, so changing the view can't restart them. */
export function App() {
  const current = useView();
  const [state, setState] = useState<FeedState>({ view: null, connection: null, error: null });
  const { view, error } = state;
  const feed = useRef<Feed | null>(null);
  const [results, setResults] = useState(NO_RESULTS);
  const loader = useRef<Results | null>(null);
  const [chat, setChat] = useState(NO_CHAT);
  const chatFeed = useRef<ChatFeed | null>(null);
  const [lastBalls, setLastBalls] = useState<Ball[]>([]);
  const commentaryFeed = useRef<CommentaryFeed | null>(null);
  /** Null until the Replay view is first opened. The live feed never knows about it. */
  const [replay, setReplay] = useState<ReplayState | null>(null);
  const player = useRef<Replay | null>(null);
  const [saved, setSaved] = useState(NOTHING_SAVED);
  const saver = useRef<Saved | null>(null);
  const [card, setCard] = useState<Choice>('current');
  const isDeviceOnline = useDeviceOnline();
  const isOffline = useOffline(state);
  // While there is no live match, the saved one stands in for it, and always says so.
  const shown = view ?? (isOffline && saved.current ? viewOfSaved(saved.current) : null);
  // If the browser couldn't store what is on screen, it must not claim to have.
  const isStored = saved.current !== null && (!view || view.balls === saved.current.balls);
  const savedAt = isOffline && isStored ? saved.current!.savedAt : null;

  function openReplay({ match }: FeedView): void {
    player.current?.stop();
    player.current = startReplay({ origin: window.location.origin, match, onChange: setReplay });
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
    saver.current = startSaved({ origin, onChange: setSaved });
    let hasOpened = false;
    feed.current = startFeed({
      origin,
      onChange(next) {
        setState(next);
        if (next.view) saver.current?.update(next.view);
      },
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
      feed.current?.stop();
      feed.current = null;
      loader.current?.stop();
      loader.current = null;
      chatFeed.current?.stop();
      chatFeed.current = null;
      commentaryFeed.current?.stop();
      commentaryFeed.current = null;
      saver.current?.stop();
      saver.current = null;
      closeReplay();
    };
  }, []);

  const wasOnline = useRef(true);
  useEffect(() => {
    if (wasOnline.current !== isDeviceOnline) feed.current?.setOnline(isDeviceOnline);
    wasOnline.current = isDeviceOnline;
  }, [isDeviceOnline]);

  // Without a connection, a notice needs room above the board.
  const isConnected = savedAt === null && state.connection !== 'reconnecting';

  const isReplayShown = current === 'replay';
  const hasView = view !== null;
  const hasReplay = replay !== null;
  useEffect(() => {
    if (isReplayShown && view && !player.current) openReplay(view);
    player.current?.setShown(isReplayShown);
    // Only what decides whether to open one, so not every ball.
  }, [isReplayShown, hasView, hasReplay]);

  const contents: Record<ViewId, (view: FeedView) => ReactNode> = {
    live: (shown) => (
      <LiveView
        view={shown}
        isSaved={savedAt !== null}
        commentary={view && lastBalls}
        predict={view && (
          <PredictStrip
            view={view}
            results={results}
            isOffline={isOffline}
            onSaved={(prediction) => loader.current?.add(prediction)}
            onRefused={() => loader.current?.reload()}
          />
        )}
      />
    ),
    replay: (view) =>
      replay && player.current ? (
        <ReplayView
          replay={replay}
          player={player.current}
          current={view.match}
          isShown={isReplayShown}
          isCurrent={replay.startSeq === view.match.matchStartSeq}
          onCurrent={() => openReplay(view)}
        />
      ) : (
        <p role="status">Loading the match…</p>
      ),
    scorecard: (view) => (
      <Scorecards view={view} savedAt={savedAt} finished={saved.finished} chosen={card} onChoose={setCard} />
    ),
    predict: (view) => (
      <Predictions
        view={view}
        results={results}
        onRetry={() => loader.current?.reload()}
        onSaved={(prediction) => loader.current?.add(prediction)}
        onRefused={() => loader.current?.reload()}
      />
    ),
    chat: (view) => (
      <Chat
        chat={chat}
        matchId={view.match.id}
        isShown={current === 'chat'}
        onRetry={() => chatFeed.current?.reload()}
        onSent={(message) => chatFeed.current?.add(message)}
      />
    ),
    ask: (view) => <Ask matchId={view.match.id} />,
  };

  return (
    <div className="app">
      <header>
        <div className="title">
          <h1>Krikbuzz Live</h1>
          <p>Simulated match</p>
        </div>
        <Account />
      </header>
      <Pinned feed={state} shown={shown} savedAt={savedAt} current={current} />
      <main className={isConnected ? undefined : 'notice'}>
        {/* All of them stay on the page, hidden, so that nothing typed or loaded is lost. */}
        {VIEWS.map(({ id }) => (
          <View key={id} id={id} isShown={id === current}>
            {id === 'live' && !shown && <BlankBoard>{!error && <p role="status">Loading the match…</p>}</BlankBoard>}
            {id === current && error && <LoadError text={error} onRetry={() => feed.current?.retry()} />}
            {id === current && id !== 'live' && !shown && !error && <p role="status">Loading the match…</p>}
            {WORKS_OFFLINE.includes(id) ? (
              <>
                {isOffline && !shown && error && <p>No match is saved on this device yet. Following one here saves it.</p>}
                {shown && contents[id](shown)}
              </>
            ) : (
              <>
                {isOffline && (
                  <p className="needs">
                    {TITLES[id]} needs a connection.
                    {view && id !== 'replay' && ' Anything you typed stays here, and nothing is sent later by itself.'}
                  </p>
                )}
                {/* It stays on the page while the connection is away, and so does what is typed. */}
                {view && contents[id](view)}
              </>
            )}
          </View>
        ))}
      </main>
      <footer>
        <WhoFor />
        <p>
          Simulation calibrated with data from <a href="https://cricsheet.org">Cricsheet</a>,{' '}
          <a href="https://opendatacommons.org/licenses/by/1-0/">ODC-By 1.0</a>
        </p>
      </footer>
    </div>
  );
}

function View({ id, isShown, children }: { id: ViewId; isShown: boolean; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  /** What was shown last. The view that the page opens with leaves the focus alone. */
  const wasShown = useRef<boolean | null>(null);

  useLayoutEffect(() => {
    const isChange = wasShown.current === false && isShown;
    wasShown.current = isShown;
    if (!isShown) return;
    document.title = `${TITLES[id]} | Krikbuzz Live`;
    if (!isChange) return;
    window.scrollTo(0, 0);
    // Keyboard and screen-reader users go on from the new view.
    heading.current!.focus({ preventScroll: true });
  }, [id, isShown]);

  return (
    // Not "chat" alone: the browser would scroll to it by itself.
    <section id={`view-${id}`} className="view" aria-labelledby={`title-${id}`} hidden={!isShown}>
      {/* On Live, the board comes first. */}
      <h2 ref={heading} id={`title-${id}`} className={id === 'live' ? 'hidden' : undefined} tabIndex={-1}>
        {TITLES[id]}
      </h2>
      {children}
    </section>
  );
}
