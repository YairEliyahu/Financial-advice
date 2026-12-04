export type RuntimeDatabaseVariable = 'APP_DATABASE_URL' | 'DATABASE_URL';

export function runtimeDatabaseSelection(
  env: NodeJS.ProcessEnv = process.env,
): { variable: RuntimeDatabaseVariable; connectionString: string } {
  const appUrl = env.APP_DATABASE_URL?.trim();
  if (appUrl) return { variable: 'APP_DATABASE_URL', connectionString: appUrl };
  const databaseUrl = env.DATABASE_URL?.trim();
  if (databaseUrl) return { variable: 'DATABASE_URL', connectionString: databaseUrl };
  throw new Error('APP_DATABASE_URL or DATABASE_URL is required');
}

export function isRoleName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 63 && !/[\s:/@]/.test(value);
}
