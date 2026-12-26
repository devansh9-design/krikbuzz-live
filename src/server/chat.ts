// Everything that reads or writes chat messages.

import type pg from 'pg';
import type { ChatMessage, MatchId, User } from '../shared/types.js';
import { AI_TIME_ZONE } from './ai-quota.js';
import type { Ai } from './ai.js';
import { toNumber } from './db.js';
import type { Limit } from './limit.js';
import { moderate } from './moderation.js';

const HISTORY = 50;

export interface Chat {
  /** Checks the message, then saves it once with the decision. */
  send(user: User, matchId: MatchId, text: string): Promise<ChatMessage | 'blocked'>;
  /** The last 50 visible messages, oldest first. */
  list(matchId: MatchId): Promise<ChatMessage[]>;
}

export function openChat(pool: pg.Pool, limit: Limit, ai: Ai): Chat {
  return {
    async send(user, matchId, text) {
      // Waiting for Gemini must never hold a place in the limit, so it comes first.
      const { isAllowed, by } = await moderate(ai, text);
      const { rows } = await limit(() =>
        pool.query(
          `INSERT INTO chat_messages (match_id, user_id, text, status, moderated_by)
           VALUES ($1, $2, $3, $4, $5) RETURNING id, match_id, user_id, text, created_at`,
          [matchId, user.id, text, isAllowed ? 'visible' : 'blocked', by],
        ),
      );
      return isAllowed ? toMessage({ ...rows[0], name: user.name }) : 'blocked';
    },

    async list(matchId) {
      const { rows } = await limit(() =>
        pool.query(
          `SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
           FROM chat_messages c JOIN users u ON u.id = c.user_id
           WHERE c.match_id = $1 AND c.status = 'visible'
           ORDER BY c.id DESC LIMIT $2`,
          [matchId, HISTORY],
        ),
      );
      return rows.reverse().map(toMessage);
    },
  };
}

/** Messages that Gemini has decided since midnight Pacific time, when its daily quota resets. */
export async function countAiMessagesToday(pool: pg.Pool, now = new Date()): Promise<number> {
  const { rows } = await pool.query(
    `SELECT count(*)::integer AS n FROM chat_messages
     WHERE moderated_by = 'ai'
       AND created_at >= date_trunc('day', $1::timestamptz AT TIME ZONE $2) AT TIME ZONE $2`,
    [now, AI_TIME_ZONE],
  );
  return rows[0].n;
}

const toMessage = (row: pg.QueryResultRow): ChatMessage => ({
  id: toNumber(row.id),
  matchId: row.match_id,
  userId: row.user_id,
  userName: row.name,
  text: row.text,
  createdAt: row.created_at.toISOString(),
});
