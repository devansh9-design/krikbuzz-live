import type { Ball } from '../shared/types.js';
import { getBallsAfter } from './api.js';

/** Every ball of the match before the one that starts at `startSeq`. Reads backwards, a page at a time. */
export async function getMatchBefore(origin: string, id: string, startSeq: number, pageSize: number): Promise<Ball[]> {
  let found: Ball[] = [];
  let since = startSeq - 1;
  let end = -1;
  while (since > 0 && end < 0) {
    const from = Math.max(0, since - pageSize);
    found = [...(await getBallsAfter(origin, id, from, since - from)), ...found];
    since = from;
    // The newest ball found is the last one of the match that is wanted.
    end = found.slice(0, -1).map((ball) => ball.result !== null).lastIndexOf(true);
  }
  return found.slice(end + 1);
}
