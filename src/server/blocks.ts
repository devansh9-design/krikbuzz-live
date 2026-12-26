// Blocks of 500 stored balls, prepared once and shared by everyone who needs them. REST keeps
// them compressed (history.ts), and the WebSocket as ready messages (catch-up.ts).

/** Block 0 has seq 1 to 500, block 1 has 501 to 1,000, and so on. */
export const BLOCK = 500;
export const blockOf = (seq: number): number => Math.floor((seq - 1) / BLOCK);
/**
 * While a deployment runs two servers, the other one can add a line without this one knowing.
 * So blocks are only kept once the other must have stopped.
 */
const KEEP_AFTER_MS = 3 * 60_000;
/** After a save whose outcome is unknown: it may still be committed a little later. */
const DOUBT_MS = 60_000;

export interface BlockOptions {
  keepAfterMs?: number;
  maxKeptBytes?: number;
  now?: () => number;
}

export interface Blocks<T> {
  /** `isEnough` can refuse one that was made too early. A new one is then made. */
  get(index: number, isEnough?: (block: T) => boolean): Promise<T>;
  /** Call it when lines of these balls were saved, or may have been. */
  changed(seqs: Iterable<number>, isCertain: boolean): void;
  /** What is in memory. */
  kept(): { blocks: number; bytes: number };
}

export function openBlocks<T>({ make, sizeOf, maxKeptBytes, keepAfterMs = KEEP_AFTER_MS, now = Date.now }: BlockOptions & {
  make(index: number): Promise<T>;
  sizeOf(block: T): number;
  maxKeptBytes: number;
}): Blocks<T> {
  const keepFrom = now() + keepAfterMs;
  /** The least recently used first. */
  const kept = new Map<number, T>();
  let keptBytes = 0;
  /** Those being made. Everyone who needs the same one at once shares it. */
  const making = new Map<number, Promise<T>>();
  /** Blocks that must not be kept yet, and until when. */
  const inDoubt = new Map<number, number>();

  function drop(index: number): void {
    const block = kept.get(index);
    if (block === undefined) return;
    keptBytes -= sizeOf(block);
    kept.delete(index);
  }

  function keep(index: number, block: T): void {
    drop(index);
    kept.set(index, block);
    keptBytes += sizeOf(block);
    for (const oldest of kept.keys()) {
      if (keptBytes <= maxKeptBytes) break;
      drop(oldest);
    }
  }

  async function get(index: number, isEnough: (block: T) => boolean = () => true): Promise<T> {
    for (;;) {
      const known = kept.get(index);
      if (known !== undefined && isEnough(known)) {
        // Moves it to the end, as the most recently used.
        kept.delete(index);
        kept.set(index, known);
        return known;
      }
      const shared = making.get(index);
      if (!shared) break;
      const block = await shared;
      if (isEnough(block)) return block;
    }
    const mayKeep = now() >= keepFrom && now() >= (inDoubt.get(index) ?? 0);
    if (mayKeep) inDoubt.delete(index);
    const made = make(index);
    making.set(index, made);
    // If a line changes meanwhile, changed() has already removed it, so it is out of date.
    const isCurrent = () => making.get(index) === made;
    try {
      const block = await made;
      if (mayKeep && isCurrent()) keep(index, block);
      return block;
    } finally {
      if (isCurrent()) making.delete(index);
    }
  }

  return {
    get,
    changed(seqs, isCertain) {
      for (const seq of seqs) {
        const index = blockOf(seq);
        drop(index);
        making.delete(index);
        if (!isCertain) inDoubt.set(index, now() + DOUBT_MS);
      }
    },
    kept: () => ({ blocks: kept.size, bytes: keptBytes }),
  };
}
