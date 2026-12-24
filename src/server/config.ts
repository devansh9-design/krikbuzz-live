const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Its message is safe to show: it never contains the connection string. */
export class ConfigError extends Error {}

/**
 * Only a local PostgreSQL is accepted for now, so a mistake can't reach a cloud database.
 * Deployment will need this rule changed on purpose.
 */
function localDatabase(name: string, value: string | undefined): { url: string; database: string } {
  if (!value) throw new ConfigError(`${name} is not set. See "Setup" in README.md.`);
  let url: URL;
  let database: string;
  try {
    url = new URL(value);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new ConfigError(`${name} is not a valid URL.`);
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new ConfigError(`${name} must start with postgresql://`);
  }
  if (!LOCAL_HOSTS.includes(url.hostname)) {
    throw new ConfigError(`${name} must point to PostgreSQL on this computer.`);
  }
  // Parameters such as ?host= would override the host checked above.
  if (url.search) throw new ConfigError(`${name} must not have parameters after "?".`);
  if (!database) throw new ConfigError(`${name} must include a database name.`);
  return { url: value, database };
}

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return localDatabase('DATABASE_URL', env.DATABASE_URL).url;
}

/** Tests delete everything in this database, so it must be clearly marked and separate. */
export function testDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const main = localDatabase('DATABASE_URL', env.DATABASE_URL);
  const test = localDatabase('TEST_DATABASE_URL', env.TEST_DATABASE_URL);
  if (!/(^|_)test($|_)/.test(test.database)) {
    throw new ConfigError('TEST_DATABASE_URL must name a test database, such as krikbuzz_test.');
  }
  if (test.database === main.database) {
    throw new ConfigError('TEST_DATABASE_URL and DATABASE_URL must name different databases.');
  }
  return test.url;
}
