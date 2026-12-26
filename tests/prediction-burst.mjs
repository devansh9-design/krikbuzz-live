// Run by prediction-load.test.ts, in its own process so that its work can't slow the server.
// Reads { port, clients, tokens, body } from stdin. Opens clients that catch up from the first
// ball, sends every prediction together, and prints how many of each status came back.

import { text } from 'node:stream/consumers';
import WebSocket from 'ws';

const { port, clients, tokens, body } = JSON.parse(await text(process.stdin));

const sockets = Array.from({ length: clients }, () => new WebSocket(`ws://localhost:${port}/ws?matchId=demo&since=0`));

async function predict(token) {
  try {
    const response = await fetch(`http://localhost:${port}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    await response.arrayBuffer();
    return response.status;
  } catch (error) {
    // Windows refuses some of several hundred connections opened together. The server never
    // saw this request, so it is sent again.
    if (error.cause?.code !== 'ECONNREFUSED') throw error;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return predict(token);
  }
}

const counts = {};
for (const status of await Promise.all(tokens.map(predict))) counts[status] = (counts[status] ?? 0) + 1;
console.log(JSON.stringify(counts));
for (const socket of sockets) socket.terminate();
