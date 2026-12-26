// Checks request bodies against the limits in SPEC 3.3. Unknown fields, such as "role" at
// signup, are ignored. No message repeats what was sent.

import { cleanChatText, isSendable, MAX_CHAT_LENGTH } from '../shared/chat.js';
import { BUCKETS, type Bucket } from '../shared/predictions.js';
import { OVERS_PER_INNINGS } from '../shared/rules.js';
import { SCENARIOS, type Scenario } from '../shared/types.js';
import { invalid } from './errors.js';
import type { Pick } from './predictions.js';

const MAX_EMAIL = 254;
const MIN_PASSWORD = 6;
const MAX_PASSWORD = 128;
const MAX_NAME = 50;
const CONTROL_CHARACTERS = /\p{Cc}/u;

/** Counts an emoji or a rare letter as one character, unlike `length`. */
const lengthOf = (text: string) => [...text].length;

export const normalEmail = (email: string) => email.trim().toLowerCase();

export function emailProblem(email: string): string | null {
  if (lengthOf(email) > MAX_EMAIL) return `Email can have at most ${MAX_EMAIL} characters.`;
  if (CONTROL_CHARACTERS.test(email) || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    return 'Enter an email address, such as name@example.com.';
  }
  return null;
}

export function passwordProblem(password: string): string | null {
  const length = lengthOf(password);
  return length < MIN_PASSWORD || length > MAX_PASSWORD
    ? `Password must have ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`
    : null;
}

type Fields = Record<string, unknown>;

function fieldsOf(body: unknown): Fields {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid('Send a JSON object.');
  }
  return body as Fields;
}

function textOf(fields: Fields, field: string): string {
  const value = fields[field];
  if (typeof value !== 'string') throw invalid(`${field} is required, as text.`);
  return value;
}

function emailOf(fields: Fields): string {
  const email = normalEmail(textOf(fields, 'email'));
  const problem = emailProblem(email);
  if (problem) throw invalid(problem);
  return email;
}

export function signupRequest(body: unknown) {
  const fields = fieldsOf(body);
  const email = emailOf(fields);
  const password = textOf(fields, 'password');
  const problem = passwordProblem(password);
  if (problem) throw invalid(problem);
  const name = textOf(fields, 'name').trim();
  if (name === '' || lengthOf(name) > MAX_NAME || CONTROL_CHARACTERS.test(name)) {
    throw invalid(`Name must have 1 to ${MAX_NAME} characters.`);
  }
  return { email, password, name };
}

/** A password that is too short is simply wrong, so it gets 401 like any other wrong one. */
export function loginRequest(body: unknown) {
  const fields = fieldsOf(body);
  const email = emailOf(fields);
  const password = textOf(fields, 'password');
  if (password === '' || lengthOf(password) > MAX_PASSWORD) {
    throw invalid(`Password must have 1 to ${MAX_PASSWORD} characters.`);
  }
  return { email, password };
}

export function predictionRequest(body: unknown): Pick {
  const { innings, over, bucket } = fieldsOf(body);
  if (innings !== 1 && innings !== 2) throw invalid('innings must be 1 or 2.');
  if (!Number.isInteger(over) || (over as number) < 1 || (over as number) > OVERS_PER_INNINGS) {
    throw invalid(`over must be a whole number from 1 to ${OVERS_PER_INNINGS}.`);
  }
  if (!BUCKETS.includes(bucket as Bucket)) {
    throw invalid(`bucket must be one of: ${BUCKETS.join(', ')}.`);
  }
  return { innings, over: over as number, bucket: bucket as Bucket };
}

/** PostgreSQL can't store some control characters, and none of these belongs in a message. */
const CONTROL_EXCEPT_SPACES = /(?![\t\n\r])\p{Cc}/u;

export function chatRequest(body: unknown): { text: string } {
  const text = cleanChatText(textOf(fieldsOf(body), 'text'));
  if (!isSendable(text) || CONTROL_EXCEPT_SPACES.test(text)) {
    throw invalid(`A message must have 1 to ${MAX_CHAT_LENGTH} characters.`);
  }
  return { text };
}

/** Up to 300 characters, like a chat message. */
export function askRequest(body: unknown): { question: string } {
  const question = cleanChatText(textOf(fieldsOf(body), 'question'));
  if (!isSendable(question) || CONTROL_EXCEPT_SPACES.test(question)) {
    throw invalid(`A question must have 1 to ${MAX_CHAT_LENGTH} characters.`);
  }
  return { question };
}

export interface SimulateRequest {
  /** Undefined: the server picks a random one. */
  seed: string | undefined;
  scenario: Scenario;
}

export function simulateRequest(body: unknown): SimulateRequest {
  const { seed, scenario = 'standard' } = body === undefined ? {} : fieldsOf(body);
  if (seed !== undefined && !(Number.isSafeInteger(seed) && (seed as number) >= 0)) {
    throw invalid(`seed must be a whole number from 0 to ${Number.MAX_SAFE_INTEGER}.`);
  }
  if (!SCENARIOS.includes(scenario as Scenario)) {
    throw invalid(`scenario must be one of: ${SCENARIOS.join(', ')}.`);
  }
  return { seed: seed === undefined ? undefined : String(seed), scenario: scenario as Scenario };
}
