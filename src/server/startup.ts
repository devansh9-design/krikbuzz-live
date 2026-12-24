import { ConfigError } from './config.js';

const HINTS: Record<string, string> = {
  ECONNREFUSED: 'PostgreSQL is not running, or DATABASE_URL has the wrong port.',
  '28P01': 'PostgreSQL refused the user name or password in DATABASE_URL.',
  '3D000': 'The database named in DATABASE_URL does not exist.',
  EADDRINUSE: 'The port is already in use. Set PORT to another one.',
};

export function reportStartupError(error: unknown): void {
  if (error instanceof ConfigError) {
    console.error(error.message);
    return;
  }
  const code = String((error as { code?: unknown } | null)?.code ?? '');
  console.error(HINTS[code] ?? (error instanceof Error ? error.message : 'Could not start.'));
}
