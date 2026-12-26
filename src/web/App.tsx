import { useEffect, useRef, useState } from 'react';
import { oversAfter } from '../shared/rules.js';
import type { Ball, Match } from '../shared/types.js';
import { Account } from './Account.js';
import { Ask } from './Ask.js';
import { Chat } from './Chat.js';
import { Commentary } from './Commentary.js';
import { startCommentary, type CommentaryFeed } from './commentary-feed.js';
import { NO_CHAT, startChat, type ChatFeed } from './chat-feed.js';
import { startFeed, type FeedState } from './feed.js';
import { Predictions } from './Predictions.js';
import { NO_RESULTS, startResults, type Results } from './results.js';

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
        if (hasOpened) commentaryFeed.current?.reload();
        hasOpened = true;
      },
      onChat: (message) => chatFeed.current?.add(message),
      onBalls: (balls, isStart) => commentaryFeed.current?.add(balls, isStart),
      onCommentary: (event) => commentaryFeed.current?.update(event),
    });
    return () => {
      feed.stop();
      loader.current?.stop();
      loader.current = null;
      chatFeed.current?.stop();
      chatFeed.current = null;
      commentaryFeed.current?.stop();
      commentaryFeed.current = null;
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
      {view && <Scoreboard match={view.match} />}
      {view && <LatestBall ball={view.latest} match={view.match} />}
      {view && view.over.length > 0 && <CurrentOver balls={view.over} />}
      {lastBalls.length > 0 && <Commentary balls={lastBalls} />}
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

function LatestBall({ ball, match }: { ball: Ball | null; match: Match }) {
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
        <strong>{ball.result}.</strong> The next match is starting.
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

function CurrentOver({ balls }: { balls: Ball[] }) {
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
