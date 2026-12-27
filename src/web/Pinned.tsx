import { useEffect, useRef, useState, type RefObject } from 'react';
import { announcementOf } from './announcement.js';
import type { FeedState, FeedView } from './feed.js';
import { savedText } from './connection.js';
import { RunsFor } from './Score.js';
import { VIEWS, type ViewId } from './views.js';

/** The way to every view, and the live score under it. On Live, only once the board has scrolled away. */
export function Pinned({ feed: { view: live, connection, error }, shown, savedAt, current }: {
  feed: FeedState;
  /** The live match, or a saved one while there is no live one. */
  shown: FeedView | null;
  /** When the score on screen was saved. Null unless it is only a saved one. */
  savedAt: number | null;
  current: ViewId;
}) {
  const nav = useRef<HTMLElement>(null);
  const isSaved = savedAt !== null;
  const isOnLive = current === 'live';
  const hasScore = useBoardGone(nav, isOnLive) || !isOnLive;
  return (
    <div className="pinned">
      <nav ref={nav} aria-label="Views">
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
      {/* On Live it lies over the page, so that showing the score moves nothing. */}
      <section aria-label="Live score" className={`now${isOnLive ? ' over-page' : ''}${hasScore ? ' has-score' : ''}`}>
        {hasScore && (shown ? <Score view={shown} isSaved={isSaved} /> : <p className="batting">{error ? 'No score yet' : 'Loading the score…'}</p>)}
        <p role="status" className={`connection ${isSaved ? 'offline' : (connection ?? '')}`}>
          {isSaved && `Offline: saved at ${savedText(savedAt)}`}
          {!isSaved && connection === 'live' && 'Live'}
          {!isSaved && connection === 'reconnecting' && 'Reconnecting…'}
        </p>
      </section>
      {/* Saved balls aren't news. */}
      <Announcer view={live} />
    </div>
  );
}

/** About the height of the score bar, which takes the place of the board's last rows. */
const BAR_PX = 56;

/** Whether the Live view's board has scrolled up out of sight. */
function useBoardGone(nav: RefObject<HTMLElement | null>, isOnLive: boolean): boolean {
  const [isGone, setIsGone] = useState(false);

  useEffect(() => {
    if (!isOnLive) return;
    function check(): void {
      // Looked up each time, because a blank board stands in for it while the match loads.
      const board = document.querySelector('#view-live .board');
      if (board) setIsGone(board.getBoundingClientRect().bottom < nav.current!.getBoundingClientRect().bottom + BAR_PX);
    }
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
      // A view always opens at its top.
      setIsGone(false);
    };
  }, [nav, isOnLive]);

  return isGone;
}

/** Not a live region, because it changes with every ball. */
function Score({ view: { match, latest }, isSaved }: { view: FeedView; isSaved: boolean }) {
  return (
    <>
      <p className="total">
        <strong className="tile">
          <RunsFor runs={match.score} wickets={match.wickets} />
        </strong>{' '}
        <span className="tile">{match.overs}</span> <span className="hidden">overs</span>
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
