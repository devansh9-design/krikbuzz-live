import { X509Certificate } from 'node:crypto';
import type { AiLimits } from './ai-quota.js';
import type { GeminiSettings } from './ai.js';
import type { CommentarySettings } from './commentary-worker.js';
import { emailProblem, normalEmail, passwordProblem } from './validation.js';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Its message is safe to show: it never contains the connection string. */
export class ConfigError extends Error {}

interface Database {
  url: string;
  name: string;
  isLocal: boolean;
}

function parseDatabase(variable: string, value: string | undefined): Database {
  if (!value) throw new ConfigError(`${variable} is not set. See "Setup" in README.md.`);
  let url: URL;
  let name: string;
  try {
    url = new URL(value);
    name = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new ConfigError(
      `${variable} is not a valid URL. Special characters in the password must be percent-encoded.`,
    );
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new ConfigError(`${variable} must start with postgresql://`);
  }
  // Parameters such as ?host= or ?sslmode= would override the checks made here.
  if (url.search) throw new ConfigError(`${variable} must not have parameters after "?".`);
  if (!name) throw new ConfigError(`${variable} must include a database name.`);
  return { url: value, name, isLocal: LOCAL_HOSTS.includes(url.hostname) };
}

export interface DatabaseSettings {
  url: string;
  /** False only for a database on this computer. */
  ssl: false | { rejectUnauthorized: true; ca?: string };
}

/** Any database on another computer is reached over TLS, and its certificate is always checked. */
export function databaseSettings(env: NodeJS.ProcessEnv = process.env, variable = 'DATABASE_URL'): DatabaseSettings {
  const { url, isLocal } = parseDatabase(variable, env[variable]);
  if (isLocal) return { url, ssl: false };
  if (!env.DATABASE_CA_CERT) return { url, ssl: { rejectUnauthorized: true } };
  // Some places that store variables keep line breaks as the two characters \n.
  const ca = env.DATABASE_CA_CERT.replaceAll('\\n', '\n').trim();
  try {
    new X509Certificate(ca);
  } catch {
    throw new ConfigError(
      'DATABASE_CA_CERT is not a certificate. Paste the whole file, including its BEGIN and END lines.',
    );
  }
  return { url, ssl: { rejectUnauthorized: true, ca } };
}

const MAX_BALL_INTERVAL_MS = 3000;

/** The brief allows at most 3 s between balls, so a longer interval is refused. */
export function ballInterval(env: NodeJS.ProcessEnv = process.env): number {
  const value = env.BALL_INTERVAL_MS;
  if (!value) return 2500;
  const interval = Number(value);
  if (!/^\d+$/.test(value) || interval < 1 || interval > MAX_BALL_INTERVAL_MS) {
    throw new ConfigError(`BALL_INTERVAL_MS must be from 1 to ${MAX_BALL_INTERVAL_MS}.`);
  }
  return interval;
}

export interface AuthSettings {
  jwtSecret: string;
  adminEmail: string;
  adminPassword: string;
}

const MIN_SECRET_LENGTH = 32;

/** Its errors name the variable, never its value. */
export function authSettings(env: NodeJS.ProcessEnv = process.env): AuthSettings {
  const read = (variable: string): string => {
    const value = env[variable];
    if (!value) throw new ConfigError(`${variable} is not set. See "Setup" in README.md.`);
    return value;
  };
  const jwtSecret = read('JWT_SECRET');
  if (jwtSecret.length < MIN_SECRET_LENGTH) {
    throw new ConfigError(`JWT_SECRET must have at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const adminEmail = normalEmail(read('ADMIN_EMAIL'));
  const adminPassword = read('ADMIN_PASSWORD');
  // The login form's limits apply here too, or the admin could never log in.
  const problem =
    (emailProblem(adminEmail) && `ADMIN_EMAIL is not valid: ${emailProblem(adminEmail)}`) ??
    (passwordProblem(adminPassword) && `ADMIN_PASSWORD is not valid: ${passwordProblem(adminPassword)}`);
  if (problem) throw new ConfigError(problem);
  return { jwtSecret, adminEmail, adminPassword };
}

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/**
 * Null without a key: local rules then decide alone. The limits have no default, so that an
 * estimate can't slip in. Its errors never repeat the key.
 */
export function aiSettings(env: NodeJS.ProcessEnv = process.env): (GeminiSettings & AiLimits) | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  // Anything else can't go in a header, and the error would then quote it.
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new ConfigError('GEMINI_API_KEY has a space or another character no key has.');
  const variables = ['GEMINI_RPM', 'GEMINI_TPM', 'GEMINI_RPD'] as const;
  const missing = variables.filter((variable) => !env[variable]);
  if (missing.length > 0) {
    throw new ConfigError(`${missing.join(', ')} must be set with GEMINI_API_KEY. See "Setup" in README.md.`);
  }
  const [rpm, tpm, rpd] = variables.map((variable) => {
    const value = env[variable]!.trim();
    if (!/^[1-9]\d{0,11}$/.test(value)) {
      throw new ConfigError(`${variable} must be a whole number above 0, without commas.`);
    }
    return Number(value);
  }) as [number, number, number];
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  if (!/^[\w.-]+$/.test(model)) throw new ConfigError(`GEMINI_MODEL is not a model name, such as ${DEFAULT_MODEL}.`);
  return { apiKey, model, rpm, tpm, rpd };
}

const MAX_COMMENTARY_BATCH = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The batch has no default, because its size was measured (SPEC 3.11). Without a key nothing is
 * sent, so it isn't needed.
 */
export function commentarySettings(hasKey: boolean, env: NodeJS.ProcessEnv = process.env): CommentarySettings {
  const read = (variable: string, most: number, fallback?: number): number => {
    const value = env[variable]?.trim();
    if (!value && fallback !== undefined) return fallback;
    if (!value) throw new ConfigError(`${variable} must be set with GEMINI_API_KEY. See "Setup" in README.md.`);
    if (!/^[1-9]\d{0,8}$/.test(value) || Number(value) > most) {
      throw new ConfigError(`${variable} must be a whole number from 1 to ${most}.`);
    }
    return Number(value);
  };
  return {
    maxBatch: read('COMMENTARY_MAX_BATCH', MAX_COMMENTARY_BATCH, hasKey ? undefined : 1),
    timeoutMs: read('COMMENTARY_TIMEOUT_MS', DAY_MS, 90_000),
    watchedGapMs: read('COMMENTARY_WATCHED_GAP_MS', DAY_MS, 30_000),
    idleGapMs: read('COMMENTARY_IDLE_GAP_MS', DAY_MS, 1_200_000),
  };
}

/**
 * Where a backup is restored: always `krikbuzz_restore`, on the same local PostgreSQL as the
 * tests. So no setting can point a restore at the live database.
 */
export function restoreDatabaseUrls(env: NodeJS.ProcessEnv = process.env): { server: string; target: string; name: string } {
  const server = testDatabaseUrl(env);
  const name = 'krikbuzz_restore';
  if (parseDatabase('DATABASE_URL', env.DATABASE_URL).name === name) throw new ConfigError(`DATABASE_URL must not name ${name}: each restore replaces it.`);
  const target = new URL(server);
  target.pathname = `/${name}`;
  return { server, target: target.href, name };
}

/** Tests delete everything in this database, so it must be clearly marked and separate. */
export function testDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const main = parseDatabase('DATABASE_URL', env.DATABASE_URL);
  const test = parseDatabase('TEST_DATABASE_URL', env.TEST_DATABASE_URL);
  if (!test.isLocal) {
    throw new ConfigError('TEST_DATABASE_URL must point to PostgreSQL on this computer.');
  }
  if (!/(^|_)test($|_)/.test(test.name)) {
    throw new ConfigError('TEST_DATABASE_URL must name a test database, such as krikbuzz_test.');
  }
  if (test.name === main.name) {
    throw new ConfigError('TEST_DATABASE_URL and DATABASE_URL must name different databases.');
  }
  return test.url;
}
