// Stands in for Google in tests, which never call the real one.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

export interface GeminiRequest {
  url: string;
  headers: http.IncomingHttpHeaders;
  /** Exactly as received. */
  raw: string;
  /** The chat message inside it. */
  message: string;
}

export interface FakeReply {
  status?: number;
  headers?: Record<string, string>;
  /** Sent as JSON, or as it is if it's text. */
  body?: unknown;
  delayMs?: number;
}

export const answer = (value: unknown, more: object = {}) => ({
  candidates: [{ content: { role: 'model', parts: [{ text: typeof value === 'string' ? value : JSON.stringify(value) }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 8, totalTokenCount: 408 },
  ...more,
});

/** Blocks a message containing "vile", which the local list doesn't know, and allows the rest. */
export const verdictFor = (message: string): FakeReply => ({
  body: answer({ decision: message.includes('vile') ? 'block' : 'allow' }),
});

export async function startFakeGemini() {
  const requests: GeminiRequest[] = [];
  const fake = {
    baseUrl: '',
    requests,
    respond: verdictFor as (message: string) => FakeReply,
    /** What a server needs to use it, with limits that are never reached unless changed. */
    settings: (limits: object = {}) => ({
      apiKey: 'test-key-never-logged', model: 'test-model', rpm: 1e6, tpm: 1e9, rpd: 1e6, baseUrl: fake.baseUrl, ...limits,
    }),
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  const server = http.createServer(async (request, response) => {
    const raw = await text(request);
    const { message } = JSON.parse(JSON.parse(raw).contents[0].parts[0].text);
    requests.push({ url: request.url!, headers: request.headers, raw, message });
    const { status = 200, headers = {}, body = {}, delayMs = 0 } = fake.respond(message);
    setTimeout(() => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    }, delayMs);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

export type FakeGemini = Awaited<ReturnType<typeof startFakeGemini>>;
