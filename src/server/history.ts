// The full history of a match centre for GET .../balls, in compressed blocks that every
// download shares (SPEC 3.3, "Serving the full history"). The WebSocket doesn't use them.

import { Readable } from 'node:stream';
import type { MatchId } from '../shared/types.js';
import { compressPiece, joinGzip, joinPlain, type Piece } from './gzip.js';
import type { Limit } from './limit.js';
import type { MatchStore, MatchStores } from './store.js';

/** Block 0 has seq 1 to 500, block 1 has 501 to 1,000, and so on. */
export const BLOCK = 500;
/**
 * While a deployment runs two servers, the other one can add a line without this one knowing.
 * So blocks are only kept once the other must have stopped.
 */
const KEEP_AFTER_MS = 3 * 60_000;
/** After a save whose outcome is unknown: it may still be committed a little later. */
const DOUBT_MS = 60_000;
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

export interface History {
  open(): Promise<Download>;
  /** Call it when lines of these balls were saved, or may have been. */
  changed(seqs: Iterable<number>, isCertain: boolean): void;
  /** What is in memory. */
  kept(): { blocks: number; bytes: number };
}

export type Histories = Record<MatchId, History>;

export interface HistoryOptions {
  keepAfterMs?: number;
  maxKeptBytes?: number;
  now?: () => number;
}

export const openHistories = (stores: MatchStores, limit: Limit, options?: HistoryOptions): Histories => ({
  demo: openHistory(stores.demo, limit, options),
  sandbox: openHistory(stores.sandbox, limit, options),
});

type Source = Pick<MatchStore, 'getBalls' | 'getLast'>;

export function openHistory(store: Source, limit: Limit, options: HistoryOptions = {}): History {
  const { keepAfterMs = KEEP_AFTER_MS, maxKeptBytes = MAX_KEPT_BYTES, now = Date.now } = options;
  const keepFrom = now() + keepAfterMs;
  /** Full blocks, the least recently used first. */
  const kept = new Map<number, Piece>();
  let keptBytes = 0;
  /** Full blocks that are being made. Downloads that need the same one at once share it. */
  const making = new Map<number, Promise<Piece>>();
  /** Blocks that must not be kept yet, and until when. */
  const inDoubt = new Map<number, number>();

  const lastSeq = async () => (await limit(() => store.getLast())).seq;

  async function make(index: number): Promise<Piece> {
    const from = index * BLOCK;
    const balls = await limit(() => store.getBalls(from, BLOCK));
    // After a database restore, seq can jump, so some may belong to a later block.
    const own = balls.filter(({ seq }) => seq <= from + BLOCK);
    return compressPiece(own.map((ball) => JSON.stringify(ball)).join(','));
  }

  function drop(index: number): void {
    keptBytes -= kept.get(index)?.data.length ?? 0;
    kept.delete(index);
  }

  function keep(index: number, piece: Piece): void {
    kept.set(index, piece);
    keptBytes += piece.data.length;
    for (const oldest of kept.keys()) {
      if (keptBytes <= maxKeptBytes) break;
      drop(oldest);
    }
  }

  async function fullBlock(index: number): Promise<Piece> {
    const known = kept.get(index);
    if (known) {
      // Moves it to the end, as the most recently used.
      kept.delete(index);
      kept.set(index, known);
      return known;
    }
    const shared = making.get(index);
    if (shared) return shared;
    const mayKeep = now() >= keepFrom && now() >= (inDoubt.get(index) ?? 0);
    if (mayKeep) inDoubt.delete(index);
    const block = make(index);
    making.set(index, block);
    // If a line changes meanwhile, changed() has already removed it, so it is out of date.
    const isCurrent = () => making.get(index) === block;
    try {
      const piece = await block;
      if (mayKeep && isCurrent()) keep(index, piece);
      return piece;
    } finally {
      if (isCurrent()) making.delete(index);
    }
  }

  /** Every block, up to the newest ball. Each is asked for only when the client is ready for it. */
  async function* pieces(last: number): AsyncGenerator<Piece> {
    for (let index = 0; ; index++) {
      const isFull = () => last >= (index + 1) * BLOCK;
      // More balls may have been bowled since the download began.
      if (!isFull()) last = await lastSeq();
      if (!isFull()) return yield await make(index);
      yield await fullBlock(index);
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
    changed(seqs, isCertain) {
      for (const seq of seqs) {
        const index = Math.floor((seq - 1) / BLOCK);
        drop(index);
        making.delete(index);
        if (!isCertain) inDoubt.set(index, now() + DOUBT_MS);
      }
    },
    kept: () => ({ blocks: kept.size, bytes: keptBytes }),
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
