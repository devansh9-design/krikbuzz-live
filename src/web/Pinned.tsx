import { useEffect, useRef, useState } from 'react';
import { announcementOf } from './announcement.js';
import type { FeedState, FeedView } from './feed.js';
import { savedText } from './connection.js';
import { VIEWS, type ViewId } from './views.js';

/** The live score and the way to every view. It stays on screen whatever is below. */
export function Pinned({ feed: { view: live, connection, error }, shown, savedAt, current }: {
  feed: FeedState;
  /** The live match, or a saved one while there is no live one. */
  shown: FeedView | null;
  /** When the score on screen was saved. Null unless it is only a saved one. */
  savedAt: number | null;
  current: ViewId;
}) {
  const isSaved = savedAt !== null;
  return (
    <div className="pinned">
      <section aria-label="Live score" className="now">
        {shown ? <Score view={shown} isSaved={isSaved} /> : <p className="batting">{error ? 'No score yet' : 'Loading the score…'}</p>}
        <p role="status" className={`connection ${isSaved ? 'offline' : (connection ?? '')}`}>
          {isSaved && `Offline: saved at ${savedText(savedAt)}`}
          {!isSaved && connection === 'live' && 'Live'}
          {!isSaved && connection === 'reconnecting' && 'Reconnecting…'}
        </p>
      </section>
      <nav aria-label="Views">
        <ul>
          {VIEWS.map(({ id, name }) => (
            <li key={id}>
              <a href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
                {name}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {/* Saved balls aren't news. */}
      <Announcer view={live} />
    </div>
  );
}

/** Not a live region, because it changes with every ball. */
function Score({ view: { match, latest }, isSaved }: { view: FeedView; isSaved: boolean }) {
  return (
    <>
      <p className="total">
        <strong>
          {match.score}/{match.wickets}
        </strong>{' '}
        <span>{match.overs} overs</span>
      </p>
      <p className="batting">
        {latest?.result
          ? `${latest.result}.${isSaved ? '' : ' The next match is starting.'}`
          : `${match.battingTeam}${match.target === null ? '' : `, target ${match.target}`}`}
      </p>
    </>
  );
}

/** Keeps the last announcement until the next one, so ordinary balls change nothing. */
function Announcer({ view }: { view: FeedView | null }) {
  const [text, setText] = useState('');
  const lastSeq = useRef<number | null>(null);

  useEffect(() => {
    if (!view) return;
    const seq = view.latest?.seq ?? 0;
    // What had happened before the page opened isn't news.
    const isNew = lastSeq.current !== null && seq > lastSeq.current;
    lastSeq.current = seq;
    const next = isNew && announcementOf(view);
    if (next) setText(next);
  }, [view]);

  return (
    <p role="status" className="hidden">
      {text}
    </p>
  );
}
