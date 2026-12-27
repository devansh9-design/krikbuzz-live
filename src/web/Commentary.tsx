import { Component, createRef, useId } from 'react';
import { oversAfter } from '../shared/rules.js';
import type { Ball } from '../shared/types.js';

/**
 * The last balls with their lines, newest first. Not a live region: lines arrive long after
 * their balls, and would interrupt a screen reader every few seconds.
 */
export function Commentary({ balls }: { balls: readonly Ball[] }) {
  // The Live and Replay views each have one.
  const id = useId();
  return (
    <section aria-labelledby={id} className="panel">
      <h3 id={id}>Commentary</h3>
      {balls.length === 0 ? <p>No balls yet. Each one gets a line soon after it is bowled.</p> : <BallList balls={balls} />}
    </section>
  );
}

interface Props {
  balls: readonly Ball[];
}

/** A ball on screen, and how far below the top of the list it is. */
interface Place {
  item: Element;
  top: number;
}

const topOf = (item: Element, box: Element) => item.getBoundingClientRect().top - box.getBoundingClientRect().top;

/**
 * Keeps the ball being read where it is when balls or lines are added above it. A reader at the
 * very top sees the newest ball instead. A class, because only a class can measure the list just
 * before it changes.
 */
class BallList extends Component<Props> {
  private readonly box = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(): Place[] {
    const box = this.box.current!;
    if (box.scrollTop <= 0) return [];
    // Only balls that start on screen: one cut off by the top edge may still get a line up there.
    // Several, because the oldest leave the list.
    return [...box.querySelectorAll('li')]
      .map((item) => ({ item, top: topOf(item, box) }))
      .filter(({ top }) => top >= 0 && top < box.clientHeight);
  }

  override componentDidUpdate(_props: Props, _state: unknown, places: Place[]): void {
    const box = this.box.current!;
    const place = places.find(({ item }) => box.contains(item));
    if (place) box.scrollTop += topOf(place.item, box) - place.top;
  }

  override render() {
    return (
      // It scrolls, so it must be reachable by keyboard.
      <div ref={this.box} className="commentary" role="group" aria-label="Commentary on the last balls, newest first" tabIndex={0}>
        <ol>
          {this.props.balls.map((ball) => (
            <li key={ball.seq}>
              <strong>{oversAfter(ball)}</strong>{' '}
              {/* The plain description stands in until the ball's line arrives. */}
              <p>
                {ball.commentary ?? ball.description}
                {ball.commentary !== null && (
                  <>
                    {' '}
                    <span className="source">{ball.commentarySource === 'ai' ? 'AI' : 'Automatic'}</span>
                  </>
                )}
              </p>
            </li>
          ))}
        </ol>
      </div>
    );
  }
}
