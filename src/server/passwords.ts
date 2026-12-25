// Argon2id, one password at a time. The work runs on another thread, so balls aren't blocked,
// and never more than one thread, so a burst of sign-ups can't take the whole small server.

import { Algorithm, hash, verify } from '@node-rs/argon2';

const OPTIONS = { algorithm: Algorithm.Argon2id, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1 };

let last: Promise<unknown> = Promise.resolve();

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = last.then(work);
  last = result.catch(() => undefined);
  return result;
}

export const hashPassword = (password: string) => inTurn(() => hash(password, OPTIONS));

export const isPassword = (passwordHash: string, password: string) =>
  inTurn(() => verify(passwordHash, password));
