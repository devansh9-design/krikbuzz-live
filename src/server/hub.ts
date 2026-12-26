// Sends balls to every connected client. How history joins on to live balls: SPEC 3.5.

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Ball, ChatEvent, ChatMessage, CommentaryEvent, MatchId, OverResult } from '../shared/types.js';
import { isMatchId, wholeNumber } from './app.js';
import { openCatchUps, type CatchUps } from './catch-up.js';
import { createLimit, type Limit } from './limit.js';
import type { MatchStores } from './store.js';
import { backoff, sleep } from './wait.js';

export const CLOSE = { invalidSince: 4400, unknownMatch: 4404, stopping: 1001 } as const;

const MAX_QUEUE = 1000;
/** Clients never need to send anything, so this only stops large messages being read. */
const MAX_CLIENT_MESSAGE_BYTES = 1024;
/** A live client with this many messages still unsent is slow, so its balls are queued. */
const MAX_UNSENT = 100;
/** Beyond this, chat waiting for a client that hardly reads would only use up memory. */
const MAX_UNSENT_BYTES = 4 * 1024 * 1024;
/** Lines sent to everyone before a ball that is due gets its turn. */
const LINES_AT_ONCE = 20;
/** A client that takes this long to catch up gets the rest of its lines by loading the balls again. */
const MAX_LATE_LINES = 5000;
const PING_MS = 25_000;
const CLOSE_WAIT_MS = 2_000;

interface QueuedBall {
  seq: number;
  text: string;
}

interface Client {
  matchId: MatchId;
  socket: WebSocket;
  /** The last seq sent, or null if the client starts at the next live ball. */
  sent: number | null;
  /** False while history is being sent. Live balls then go into the queue. */
  live: boolean;
  queue: QueuedBall[];
  /** Commentary that arrived while history was being sent. It follows the balls it belongs to. */
  lateLines: string[];
  /** The database may hold balls after `sent` that aren't in the queue. */
  needsHistory: boolean;
  /** The first ball published since this client joined. */
  firstPublished: number | null;
  /** Messages given to the socket but not yet passed to the network. */
  unsent: number;
  onDrain: (() => void) | null;
  answered: boolean;
}

export interface Hub {
  /** Handles the HTTP server's "upgrade" event. */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  /**
   * Sends a ball that is already committed to that match's clients. Balls must be published in order. Resolves to the
   * number of live clients it was sent to, once the network has taken it for all of them.
   */
  publish(matchId: MatchId, ball: Ball): Promise<number>;
  /**
   * Sends an over's result to live clients whose last ball is `lastSeq`, the one that ended it.
   * It has no seq, and a client that isn't live never gets it.
   */
  publishOver(matchId: MatchId, result: OverResult, lastSeq: number): void;
  /** Sends a saved message to every open client of its match centre, live or still catching up. */
  publishChat(message: ChatMessage): void;
  /** Sends saved lines to every open client of that match centre. */
  publishCommentary(matchId: MatchId, lines: readonly CommentaryEvent[]): Promise<void>;
  /** Closes every client with 1001. */
  close(): Promise<void>;
}

export interface HubOptions {
  stores: MatchStores;
  onError(error: unknown, message: string): void;
  /** Shared with everything else that isn't a ball. */
  limit?: Limit;
  /** Stored balls for clients that catch up. Someone must tell it about changed lines. */
  catchUps?: CatchUps;
  /** Called with the number of open connections to a match centre each time it changes. */
  onWatching?(matchId: MatchId, connections: number): void;
  pingMs?: number;
}

export function createHub({
  stores, onError, limit: readHistory = createLimit(), catchUps = openCatchUps(stores, readHistory), onWatching, pingMs = PING_MS,
}: HubOptions): Hub {
  // No compression, on purpose: ws would compress each ball again for every client, on a server
  // with 0.1 CPU, and a ball alone is too small to shrink much (SPEC 3.5).
  const server = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES, perMessageDeflate: false });
  const clients = new Set<Client>();
  /** The last seq published to each match centre by this server. */
  const published: Partial<Record<MatchId, number>> = {};
  let closing = false;
  let lastTurn = Promise.resolve();

  /**
   * Clients that share a block get it at the same moment. They send it one at a time, with room
   * between them for a live ball.
   */
  const nextTurn = () => (lastTurn = lastTurn.then(() => new Promise((resolve) => setImmediate(resolve))));

  const isOpen = ({ socket }: Client) => socket.readyState === socket.OPEN;

  function countWatching(matchId: MatchId): void {
    onWatching?.(matchId, [...clients].filter((client) => client.matchId === matchId).length);
  }

  /** For messages that aren't balls. They must not count as unsent, which would hold up catching up. */
  function sendAside({ socket }: Client, text: string): void {
    if (socket.readyState !== socket.OPEN) return;
    // The page then reconnects and loads what it has missed.
    if (socket.bufferedAmount > MAX_UNSENT_BYTES) socket.terminate();
    else socket.send(text, () => undefined);
  }

  function send(client: Client, { seq, text }: QueuedBall, onTaken?: () => void): void {
    client.sent = seq;
    transmit(client, text, onTaken);
  }

  function transmit(client: Client, text: string, onTaken?: () => void): void {
    client.unsent++;
    client.socket.send(text, () => {
      client.unsent--;
      // A slow client that is still receiving isn't dead, even if its ping is behind the balls.
      client.answered = true;
      if (client.unsent === 0) client.onDrain?.();
      onTaken?.();
    });
  }

  /** Resolves when the network has taken everything, or the socket has closed. */
  function drained(client: Client): Promise<void> {
    if (client.unsent === 0 || !isOpen(client)) return Promise.resolve();
    return new Promise((resolve) => {
      client.onDrain = () => {
        client.onDrain = null;
        resolve();
      };
    });
  }

  function join(socket: WebSocket, matchId: MatchId, since: number | null): void {
    const client: Client = {
      matchId,
      socket,
      sent: since,
      live: since === null,
      queue: [],
      lateLines: [],
      needsHistory: since !== null,
      firstPublished: null,
      unsent: 0,
      onDrain: null,
      answered: true,
    };
    socket.on('pong', () => (client.answered = true));
    socket.on('close', () => {
      clients.delete(client);
      client.queue = [];
      client.lateLines = [];
      countWatching(matchId);
      client.onDrain?.();
    });
    // From here on, every published ball reaches this client's queue. Only then is history read.
    clients.add(client);
    countWatching(matchId);
    if (since !== null) void catchUp(client, true);
  }

  function publish(matchId: MatchId, ball: Ball): Promise<number> {
    const queued = { seq: ball.seq, text: JSON.stringify(ball) };
    published[matchId] = ball.seq;
    const taken: Promise<void>[] = [];
    for (const client of clients) {
      if (client.matchId !== matchId || !isOpen(client)) continue;
      client.firstPublished ??= ball.seq;
      client.sent ??= ball.seq - 1;
      if (client.live) {
        if (ball.seq <= client.sent) continue;
        if (ball.seq === client.sent + 1 && client.unsent <= MAX_UNSENT) {
          taken.push(new Promise((resolve) => send(client, queued, resolve)));
          continue;
        }
        client.live = false;
        client.queue.push(queued);
        void catchUp(client, false);
        continue;
      }
      client.queue.push(queued);
      if (client.queue.length > MAX_QUEUE) {
        client.queue = [];
        client.needsHistory = true;
      }
    }
    return Promise.all(taken).then(() => taken.length);
  }

  /** Runs until the client is live again. Only one runs for each client. */
  async function catchUp(client: Client, checkStart: boolean): Promise<void> {
    const store = stores[client.matchId];
    let failures = 0;
    /** The queue starts beyond the next seq, so the database must say what is between. */
    let gap = false;
    while (isOpen(client)) {
      try {
        if (checkStart) {
          const latest = (await readHistory(() => store.getLast())).seq;
          checkStart = false;
          if (client.sent! > latest) {
            // Beyond the latest ball: live only.
            const first = client.firstPublished;
            client.sent = first === null ? null : first - 1;
            // Unless the queue has overflowed, it still holds everything since the start.
            client.needsHistory = first !== null && client.queue[0]?.seq !== first;
          }
        }
        await drained(client);
        if (!client.needsHistory) {
          gap = !sendQueue(client);
          if (!gap) return;
        }

        // publish() sets this again if the queue overflows during the read.
        client.needsHistory = false;
        let found: Awaited<ReturnType<CatchUps[MatchId]['after']>>;
        try {
          found = await catchUps[client.matchId].after(client.sent!, published[client.matchId] ?? 0);
        } catch (error) {
          client.needsHistory = true;
          throw error;
        }
        const { balls, hasMore } = found;
        if (balls.length > 0) await nextTurn();
        if (!isOpen(client)) return;
        for (const ball of balls) send(client, ball);
        if (hasMore) client.needsHistory = true;
        if (gap && balls.length === 0 && !client.needsHistory && client.queue[0]) {
          // Nothing is stored in between, so the jump is real.
          client.sent = client.queue[0].seq - 1;
        }
        gap = false;
        failures = 0;
      } catch (error) {
        onError(error, 'Could not read history for a client; trying again');
        await sleep(backoff(failures++));
      }
    }
  }

  /**
   * Sends the queue and switches to live. There is no await in here, so no ball can be
   * published in between. Returns false if a ball is missing before the rest of the queue.
   */
  function sendQueue(client: Client): boolean {
    for (const [index, queued] of client.queue.entries()) {
      if (queued.seq <= client.sent!) continue;
      if (queued.seq !== client.sent! + 1) {
        client.queue = client.queue.slice(index);
        return false;
      }
      send(client, queued);
    }
    client.queue = [];
    client.live = true;
    for (const text of client.lateLines) sendAside(client, text);
    client.lateLines = [];
    return true;
  }

  const pings = setInterval(() => {
    for (const client of clients) {
      if (!client.answered) {
        client.socket.terminate();
        continue;
      }
      client.answered = false;
      if (isOpen(client)) client.socket.ping();
    }
  }, pingMs);

  return {
    publish,

    publishOver(matchId, result, lastSeq) {
      const text = JSON.stringify(result);
      for (const client of clients) {
        if (client.matchId !== matchId || !client.live || client.sent !== lastSeq) continue;
        if (isOpen(client)) transmit(client, text);
      }
    },

    publishChat(message) {
      const text = JSON.stringify({ type: 'chat', message } satisfies ChatEvent);
      for (const client of clients) if (client.matchId === message.matchId) sendAside(client, text);
    },

    async publishCommentary(matchId, lines) {
      for (let from = 0; from < lines.length; from += LINES_AT_ONCE) {
        if (from > 0) await new Promise((resolve) => setImmediate(resolve));
        const texts = lines.slice(from, from + LINES_AT_ONCE).map((line) => JSON.stringify(line));
        for (const client of clients) {
          if (client.matchId !== matchId) continue;
          if (client.live) for (const text of texts) sendAside(client, text);
          else if (client.lateLines.length < MAX_LATE_LINES) client.lateLines.push(...texts);
        }
      }
    },

    upgrade(request, stream, head) {
      const url = parseUrl(request.url);
      if (closing || url?.pathname !== '/ws') {
        stream.on('error', () => stream.destroy());
        const status = closing ? '503 Service Unavailable' : '404 Not Found';
        stream.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
        return;
      }
      server.handleUpgrade(request, stream, head, (socket) => {
        // For example, a message over the size limit. ws closes the socket itself.
        socket.on('error', () => undefined);
        const [matchId, ...others] = url.searchParams.getAll('matchId');
        if (!isMatchId(matchId) || others.length > 0) {
          return socket.close(CLOSE.unknownMatch, 'There is no such match.');
        }
        const sinces = url.searchParams.getAll('since');
        const since = sinces.length === 1 ? wholeNumber(sinces[0]) : null;
        if (sinces.length > 0 && since === null) {
          return socket.close(CLOSE.invalidSince, 'since must be a whole number of 0 or more.');
        }
        join(socket, matchId, since);
      });
    },

    async close() {
      closing = true;
      clearInterval(pings);
      const sockets = [...server.clients];
      const allClosed = Promise.all(
        sockets.map((socket) => new Promise((resolve) => socket.once('close', resolve))),
      );
      for (const socket of sockets) socket.close(CLOSE.stopping, 'The server is stopping.');
      const giveUp = setTimeout(() => {
        for (const socket of sockets) socket.terminate();
      }, CLOSE_WAIT_MS);
      await allClosed;
      clearTimeout(giveUp);
    },
  };
}

function parseUrl(path = '/'): URL | null {
  try {
    return new URL(path, 'http://localhost');
  } catch {
    return null;
  }
}
