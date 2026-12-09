// Tests and e2e must never open a Neon host. Production cleanup is a separate script
// and is the only path allowed to use MIGRATION_DATABASE_URL.

const DATABASE_ENV_KEYS = [
  'DATABASE_URL',
  'DATABASE_URL_UNPOOLED',
  'MIGRATION_DATABASE_URL',
  'POSTGRES_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_URL_NO_SSL',
  'POSTGRES_PRISMA_URL',
  'PGHOST',
  'PGHOST_UNPOOLED',
  'PGPORT',
  'PGUSER',
  'PGPASSWORD',
  'PGDATABASE',
  'POSTGRES_HOST',
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DATABASE',
] as const;

export function isNeonHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  return host === 'neon.tech' || host.endsWith('.neon.tech');
}

export function assertNotNeonHost(connectionString: string, label: string): void {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(`${label} is not a postgres URL`);
  }
  const hosts = [url.hostname];
  const hostParam = url.searchParams.get('host');
  if (hostParam) hosts.push(hostParam);
  for (const host of hosts) {
    if (isNeonHost(host)) {
      throw new Error(`${label} points at ${host}. Refusing to run against a *.neon.tech host.`);
    }
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Destructive helpers (tenant purge, e2e cleanup) may only open a database on this machine. */
export function assertLocalDatabase(connectionString: string | undefined, label: string): void {
  if (!connectionString?.trim()) throw new Error(`${label} is required`);
  assertNotNeonHost(connectionString, label);
  const url = new URL(connectionString);
  const hostParam = url.searchParams.get('host');
  const hosts = [url.hostname, ...(hostParam ? [hostParam] : [])].map((host) => host.trim().toLowerCase());
  for (const host of hosts) {
    const local = host === '' || host.startsWith('/') || LOCAL_HOSTS.has(host);
    if (!local) throw new Error(`${label} points at ${host}. Refusing to run against a database that is not local.`);
  }
}

export function databaseEnvKeys(): readonly string[] {
  return DATABASE_ENV_KEYS;
}
