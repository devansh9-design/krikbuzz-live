// Stored balls as ready WebSocket messages, for clients that are catching up (SPEC 3.5). Fifty
// that need the same balls share one database read and one copy in memory.

import type { MatchId } from '../shared/types.js';
import { BLOCK, openBlocks, type BlockOptions, type Blocks } from './blocks.js';
import type { Limit } from './limit.js';
import type { MatchStore, MatchStores } from './store.js';

/** For each match centre: about 30 blocks. Clients that catch up together are close to each other. */
const MAX_KEPT_BYTES = 8 * 1024 * 1024;

export interface ReadyBall {
  seq: number;
  /**
   * One "ball" message. A string, not a part of one large buffer: on Windows, a socket could
   * report such parts as sent while the client was reading nothing, so nobody waited for it.
   */
  text: string;
}

export interface CatchUp extends Pick<Blocks<unknown>, 'changed' | 'kept'> {
  /**
   * The next balls after `sent`, at most 500, and whether there may be more after them. They go
   * at least as far as `published`, because later ones reach the client in another way.
   */
  after(sent: number, published: number): Promise<{ balls: ReadyBall[]; hasMore: boolean }>;
}

export type CatchUps = Record<MatchId, CatchUp>;

export const openCatchUps = (stores: MatchStores, limit: Limit, options?: BlockOptions): CatchUps => ({
  demo: openCatchUp(stores.demo, limit, options),
  sandbox: openCatchUp(stores.sandbox, limit, options),
});

interface Ready {
  balls: ReadyBall[];
  bytes: number;
  /** Its last ball is stored, so no more will join. */
  isFull: boolean;
  /** The first ball after a jump in seq, which can only follow a database restore. */
  next: number | null;
}

export function openCatchUp(store: Pick<MatchStore, 'getBalls'>, limit: Limit, options: BlockOptions = {}): CatchUp {
  async function make(index: number): Promise<Ready> {
    const end = (index + 1) * BLOCK;
    const found = await limit(() => store.getBalls(end - BLOCK, BLOCK));
    const own = found.filter(({ seq }) => seq <= end);
    const balls = own.map((ball) => ({ seq: ball.seq, text: JSON.stringify(ball) }));
    const bytes = balls.reduce((sum, { text }) => sum + text.length, 0);
    const next = found[own.length]?.seq ?? null;
    return { balls, bytes, next, isFull: next !== null || own.at(-1)?.seq === end };
  }

  const blocks = openBlocks<Ready>({
    make, sizeOf: ({ bytes }) => bytes, maxKeptBytes: MAX_KEPT_BYTES, ...options,
  });

  return {
    async after(sent, published) {
      for (;;) {
        const { balls, isFull, next } = await blocks.get(
          Math.floor(sent / BLOCK),
          (block) => block.isFull || (block.balls.at(-1)?.seq ?? 0) >= published,
        );
        const wanted = balls.filter(({ seq }) => seq > sent);
        if (wanted.length === 0 && next !== null) {
          sent = next - 1;
          continue;
        }
        return { balls: wanted, hasMore: isFull };
      }
    },
    changed: blocks.changed,
    kept: blocks.kept,
  };
}
