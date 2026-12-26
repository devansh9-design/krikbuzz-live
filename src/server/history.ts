// The full history of a match centre for GET .../balls, in compressed blocks that every
// download shares (SPEC 3.3, "Serving the full history"). The WebSocket has its own (catch-up.ts).

import { Readable } from 'node:stream';
import type { MatchId } from '../shared/types.js';
import { BLOCK, openBlocks, type BlockOptions, type Blocks } from './blocks.js';
import { compressPiece, joinGzip, joinPlain, type Piece } from './gzip.js';
import type { Limit } from './limit.js';
import type { MatchStore, MatchStores } from './store.js';

/**
 * The most memory for the blocks of one match centre. Real lines need about 30 bytes a ball, so
 * the 1.35 million balls expected by 31 Jan fit.
 */
const MAX_KEPT_BYTES = 48 * 1024 * 1024;

export interface Download {
  /** How many balls it has, or a few more if seq has ever jumped. */
  balls: number;
  /** Reads the first block before it resolves, so that a failure can still become a proper error. */
  start(asGzip: boolean): Promise<Readable>;
}

export interface History extends Pick<Blocks<Piece>, 'changed' | 'kept'> {
  open(): Promise<Download>;
}

export type Histories = Record<MatchId, History>;

export const openHistories = (stores: MatchStores, limit: Limit, options?: BlockOptions): Histories => ({
  demo: openHistory(stores.demo, limit, options),
  sandbox: openHistory(stores.sandbox, limit, options),
});

type Source = Pick<MatchStore, 'getBalls' | 'getLast'>;

export function openHistory(store: Source, limit: Limit, options: BlockOptions = {}): History {
  const lastSeq = async () => (await limit(() => store.getLast())).seq;

  async function make(index: number): Promise<Piece> {
    const from = index * BLOCK;
    const balls = await limit(() => store.getBalls(from, BLOCK));
    // After a database restore, seq can jump, so some may belong to a later block.
    const own = balls.filter(({ seq }) => seq <= from + BLOCK);
    return compressPiece(own.map((ball) => JSON.stringify(ball)).join(','));
  }

  const blocks = openBlocks<Piece>({ make, sizeOf: ({ data }) => data.length, maxKeptBytes: MAX_KEPT_BYTES, ...options });

  /** Every block, up to the newest ball. Each is asked for only when the client is ready for it. */
  async function* pieces(last: number): AsyncGenerator<Piece> {
    for (let index = 0; ; index++) {
      const isFull = () => last >= (index + 1) * BLOCK;
      // More balls may have been bowled since the download began.
      if (!isFull()) last = await lastSeq();
      if (!isFull()) return yield await make(index);
      yield await blocks.get(index);
    }
  }

  return {
    async open() {
      const last = await lastSeq();
      return {
        balls: last,
        async start(asGzip) {
          const body = (asGzip ? joinGzip : joinPlain)('{"balls":[', pieces(last), ',', ']}');
          const first = await body.next();
          // It holds one chunk at most while the client is busy, and ends when the client leaves.
          return Readable.from(startingWith(first, body), { objectMode: true, highWaterMark: 1 });
        },
      };
    },
    changed: blocks.changed,
    kept: blocks.kept,
  };
}

async function* startingWith(first: IteratorResult<Buffer>, rest: AsyncGenerator<Buffer>): AsyncGenerator<Buffer> {
  try {
    if (!first.done) yield first.value;
    yield* rest;
  } finally {
    await rest.return(undefined);
  }
}
