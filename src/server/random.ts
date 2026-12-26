import { createHmac } from 'node:crypto';

export type Random = () => number;

/**
 * Repeatable numbers from 0 up to 1. The label is a delivery's position in its match, "setup"
 * for the choices made before the first ball, or "extras" for that scenario's plan. HMAC is used because a simple
 * generator's seed could be worked out from the public balls, revealing future overs. "profile" goes with a
 * player's name instead of a seed.
 */
export function randomFor(seed: string, label: number | 'setup' | 'extras' | 'profile'): Random {
  let block = Buffer.alloc(0);
  let offset = 0;
  let blockNumber = 0;
  return () => {
    if (offset >= block.length) {
      block = createHmac('sha256', seed).update(`${label}:${blockNumber++}`).digest();
      offset = 0;
    }
    const value = block.readUInt32BE(offset) / 2 ** 32;
    offset += 4;
    return value;
  };
}

export function pickOne<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error('Nothing to pick from');
  return item;
}

export function pickWeighted<K extends string>(random: Random, weights: Record<K, number>): K {
  const entries = Object.entries(weights) as [K, number][];
  let left = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [key, weight] of entries) {
    left -= weight;
    if (left < 0) return key;
  }
  return entries[entries.length - 1]![0];
}
