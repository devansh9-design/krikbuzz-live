// The only code that calls Gemini. Each call asks for one JSON answer with a fixed shape, and
// never throws: the caller decides what to do without an answer.
// Request and reply format: https://ai.google.dev/api/generate-content (checked 26 Dec 2026).

import type { AiFeature, AiQuota, QuotaRefusal } from './ai-quota.js';

export interface GeminiSettings {
  apiKey: string;
  model: string;
}

export interface Question {
  feature: AiFeature;
  instructions: string;
  /** Untrusted text goes only here. */
  input: string;
  /** JSON Schema of the answer. */
  schema: object;
  timeoutMs: number;
  /** The most the answer may use, thinking included. Default 512. */
  maxOutputTokens?: number;
  /**
   * Asked just before sending, once the limits a minute allow it. If it says no, nothing is
   * sent, and the reason is "day_limit". It must not throw.
   */
  confirm?(): Promise<boolean>;
  /** Gives up at once, with the reason "stopped". */
  signal?: AbortSignal;
}

export type AiFailure = QuotaRefusal | 'no_key' | 'timeout' | 'error' | 'unreadable' | 'stopped';

export type AiReply = {
  /** Input and output tokens together, if Gemini said. */
  tokens?: number;
  /** Input tokens alone. The rest are output, thinking included. */
  inputTokens?: number;
} & (
  | { outcome: 'answered'; /** Parsed, but not checked against the schema. */ answer: unknown }
  | { outcome: 'refused'; /** Gemini's own safety filter stopped it. */ }
  | { outcome: 'failed'; reason: AiFailure }
);

export interface Ai {
  ask(question: Question): Promise<AiReply>;
}

export interface AiOptions {
  settings: GeminiSettings;
  quota: AiQuota;
  /** Told about each request that failed. Never given the input, the key or Google's text. */
  onFailure?(reason: AiFailure, status: number | null): void;
  /** Tests use their own server. */
  baseUrl?: string;
}

const GOOGLE = 'https://generativelanguage.googleapis.com';
/** Enough for a short answer, and for the little thinking that MINIMAL still allows. */
const DEFAULT_OUTPUT_TOKENS = 512;
/** Used when Google says "too many requests" without saying for how long. */
const DEFAULT_WAIT_MS = 60_000;
const SAFETY_REASONS = ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'];

/** For when there is no key. */
export const NO_AI: Ai = { ask: async () => ({ outcome: 'failed', reason: 'no_key' }) };

export function createAi({ settings, quota, onFailure, baseUrl = GOOGLE }: AiOptions): Ai {
  const url = `${baseUrl}/v1beta/models/${settings.model}:generateContent`;

  return {
    async ask({ feature, instructions, input, schema, timeoutMs, maxOutputTokens = DEFAULT_OUTPUT_TOKENS, confirm, signal: stop }) {
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: 'user', parts: [{ text: input }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
          thinkingConfig: { thinkingLevel: 'MINIMAL' },
          maxOutputTokens,
        },
      });
      const place = quota.take(feature, estimateTokens(body));
      if (typeof place === 'string') return { outcome: 'failed', reason: place };
      if (confirm && !(await confirm())) {
        place.cancel();
        return { outcome: 'failed', reason: 'day_limit' };
      }

      const fail = (reason: AiFailure, status: number | null = null): AiReply => {
        if (stop?.aborted) return { outcome: 'failed', reason: 'stopped' };
        onFailure?.(reason, status);
        return { outcome: 'failed', reason };
      };
      // It covers reading the reply too.
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = stop ? AbortSignal.any([timeout, stop]) : timeout;
      let response: Response;
      let reply: unknown;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
          body,
          signal,
          // Following one could send the key to another address.
          redirect: 'error',
        });
        reply = await response.json().catch(() => null);
        if (response.status === 429) obeyLimit(response, reply, quota);
        if (signal.aborted) return fail('timeout', response.status);
      } catch {
        // The error isn't passed on, because its text could quote the request.
        return fail(signal.aborted ? 'timeout' : 'error');
      }
      if (!response.ok) return fail('error', response.status);

      const { promptFeedback, candidates, usageMetadata } = (reply ?? {}) as GeminiReply;
      const used = { tokens: usageMetadata?.totalTokenCount, inputTokens: usageMetadata?.promptTokenCount };
      // The limit a minute counts input only.
      if (usageMetadata?.promptTokenCount) place.setTokens(usageMetadata.promptTokenCount);
      const candidate = candidates?.[0];
      const stoppedBy = promptFeedback?.blockReason ?? candidate?.finishReason ?? '';
      if (SAFETY_REASONS.includes(stoppedBy)) return { outcome: 'refused', ...used };
      try {
        if (stoppedBy !== 'STOP') throw new Error('The answer is not complete');
        const text = candidate!.content!.parts!
          .filter((part) => !part.thought)
          .map((part) => part.text ?? '')
          .join('');
        return { outcome: 'answered', answer: JSON.parse(text), ...used };
      } catch {
        return { ...fail('unreadable', response.status), ...used };
      }
    },
  };
}

/** The parts of a reply that are used. Anything may be missing. */
interface GeminiReply {
  promptFeedback?: { blockReason?: string };
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
  }[];
  usageMetadata?: { promptTokenCount?: number; totalTokenCount?: number };
}

/**
 * Google's figure is about 4 characters a token, for English. Hindi needs more tokens, and has
 * 3 bytes a character, so a third of the bytes is on the high side for both.
 */
const estimateTokens = (body: string): number => Math.ceil(Buffer.byteLength(body) / 3);

/** From "34", "34s" or "34.07s"; 0 if it says nothing usable. */
const secondsIn = (text: unknown): number =>
  Number(typeof text === 'string' ? /^(\d+(?:\.\d+)?)s?$/.exec(text)?.[1] : 0) || 0;

/**
 * Google's standard error details, or else a header, say how long to wait. The details also
 * name the quota that has run out.
 */
function obeyLimit(response: Response, reply: unknown, quota: AiQuota): void {
  const found = (reply as { error?: { details?: unknown } } | null)?.error?.details;
  const details = (Array.isArray(found) ? found : []) as ({ retryDelay?: unknown; violations?: unknown } | null)[];
  const asked = Math.max(
    secondsIn(response.headers.get('retry-after')),
    ...details.map((detail) => secondsIn(detail?.retryDelay)),
  );
  quota.waitFor(asked * 1000 || DEFAULT_WAIT_MS);
  if (details.some((detail) => /"quotaId":"[^"]*PerDay/.test(JSON.stringify(detail?.violations) ?? ''))) {
    quota.waitForNextDay();
  }
}
