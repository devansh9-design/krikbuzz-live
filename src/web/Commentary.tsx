import { Component, createRef } from 'react';
import { oversAfter } from '../shared/rules.js';
import type { Ball } from '../shared/types.js';

/**
 * The last balls with their lines, newest first. Not a live region: lines arrive long after
 * their balls, and "Latest ball" already announces those.
 */
export function Commentary({ balls }: { balls: readonly Ball[] }) {
  return (
    <section aria-labelledby="commentary-title" className="panel">
      <h2 id="commentary-title">Commentary</h2>
      <BallList balls={balls} />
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
              <p>
                <strong>{oversAfter(ball)}</strong> {ball.description}
              </p>
              {ball.commentary !== null && (
                <p>
                  <span className="source">{ball.commentarySource === 'ai' ? 'AI' : 'Automatic'}</span> {ball.commentary}
                </p>
              )}
            </li>
          ))}
        </ol>
      </div>
    );
  }
}
