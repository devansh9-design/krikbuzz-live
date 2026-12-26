// The only code that reads or writes users. Passwords and hashes never leave it.

import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { AuthResponse, User } from '../shared/types.js';
import { createLimit, type Limit } from './limit.js';
import { hashPassword, isPassword } from './passwords.js';
import { createToken, readToken } from './tokens.js';

export interface Accounts {
  /** Always creates a fan. Null if the email is taken. */
  signup(details: { email: string; password: string; name: string }): Promise<AuthResponse | null>;
  /** Null for a wrong password or an unknown email. */
  login(email: string, password: string): Promise<AuthResponse | null>;
  /** The user as stored now, so a changed role counts at once. Null if the token is no good. */
  userOf(token: string): Promise<User | null>;
  /** False, with nothing changed, if a fan already has this email. */
  ensureAdmin(email: string, password: string): Promise<boolean>;
}

/** The tables must exist already. */
export async function openAccounts(
  pool: pg.Pool,
  jwtSecret: string,
  limit: Limit = createLimit(),
): Promise<Accounts> {
  // Only the query itself has a place in the limit, never the slow work on passwords.
  const query = (text: string, values: unknown[]) => limit(() => pool.query(text, values));

  // Checked when the email is unknown, so that takes as long as a wrong password.
  const nobodysHash = await hashPassword(randomUUID());

  const find = async (column: 'id' | 'email', value: string) => {
    const { rows } = await query(
      `SELECT id, email, name, role, password_hash FROM users WHERE ${column} = $1`,
      [value],
    );
    return rows[0] as (User & { password_hash: string }) | undefined;
  };

  /** Null if the email is taken, even by a request at the same moment. */
  async function insert(email: string, password: string, name: string, role: User['role']) {
    const { rows } = await query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [email, await hashPassword(password), name, role],
    );
    return rows[0] ? publicUser(rows[0]) : null;
  }

  const welcome = async (user: User): Promise<AuthResponse> => ({
    token: await createToken(user.id, jwtSecret),
    user,
  });

  return {
    async signup({ email, password, name }) {
      // Saves hashing a password for nothing. insert() is what makes it certain.
      if (await find('email', email)) return null;
      const user = await insert(email, password, name, 'fan');
      return user && welcome(user);
    },

    async login(email, password) {
      const row = await find('email', email);
      const matches = await isPassword(row?.password_hash ?? nobodysHash, password);
      return row && matches ? welcome(publicUser(row)) : null;
    },

    async userOf(token) {
      const id = await readToken(token, jwtSecret);
      const row = id === null ? undefined : await find('id', id);
      return row ? publicUser(row) : null;
    },

    async ensureAdmin(email, password) {
      for (;;) {
        const row = await find('email', email);
        if (!row) {
          if (await insert(email, password, 'Admin', 'admin')) return true;
          continue; // Another server has just created it.
        }
        if (row.role !== 'admin') return false;
        if (!(await isPassword(row.password_hash, password))) {
          await query('UPDATE users SET password_hash = $2 WHERE id = $1', [
            row.id, await hashPassword(password),
          ]);
        }
        return true;
      }
    },
  };
}

const publicUser = ({ id, email, name, role }: User): User => ({ id, email, name, role });
