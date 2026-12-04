import { describe, expect, it } from 'vitest';
import { isRoleName, runtimeDatabaseSelection } from './runtimeDatabase.js';

const appUrl = 'postgresql://shadow_app:secret@127.0.0.1:5432/app';
const databaseUrl = 'postgresql://owner:secret@127.0.0.1:5432/owner';

describe('runtime database selection', () => {
  it('uses APP_DATABASE_URL when it is set', () => {
    const selected = runtimeDatabaseSelection({ APP_DATABASE_URL: appUrl, DATABASE_URL: databaseUrl });
    expect(selected).toEqual({ variable: 'APP_DATABASE_URL', connectionString: appUrl });
  });

  it('falls back to DATABASE_URL when APP_DATABASE_URL is missing or blank', () => {
    expect(runtimeDatabaseSelection({ DATABASE_URL: databaseUrl })).toEqual({
      variable: 'DATABASE_URL',
      connectionString: databaseUrl,
    });
    expect(runtimeDatabaseSelection({ APP_DATABASE_URL: '   ', DATABASE_URL: `  ${databaseUrl}  ` })).toEqual({
      variable: 'DATABASE_URL',
      connectionString: databaseUrl,
    });
  });

  it('fails when neither variable is set', () => {
    expect(() => runtimeDatabaseSelection({})).toThrow(/APP_DATABASE_URL or DATABASE_URL/);
  });

  it('accepts a role name and rejects a connection string', () => {
    expect(isRoleName('shadow_app')).toBe(true);
    expect(isRoleName(appUrl)).toBe(false);
    expect(isRoleName('')).toBe(false);
  });
});
