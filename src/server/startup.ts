import { ConfigError } from './config.js';

const HINTS: Record<string, string> = {
  ECONNREFUSED: 'PostgreSQL is not running, or DATABASE_URL has the wrong port.',
  '28P01': 'PostgreSQL refused the user name or password in DATABASE_URL.',
  '3D000': 'The database named in DATABASE_URL does not exist.',
  ENOTFOUND: 'The host in DATABASE_URL was not found.',
  ENETUNREACH: "DATABASE_URL can't be reached. On Render, use Supabase's session pooler, not its direct address.",
  SELF_SIGNED_CERT_IN_CHAIN: "The database's certificate could not be checked. Set DATABASE_CA_CERT to its root certificate.",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'DATABASE_CA_CERT is not the root certificate of this database.',
  ERR_TLS_CERT_ALTNAME_INVALID: "The database's certificate is for another host.",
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
