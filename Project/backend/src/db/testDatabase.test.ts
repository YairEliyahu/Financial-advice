import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { assertLocalDatabase, assertNotNeonHost, isNeonHost } from '../../../shared/refuseNeon.js';
import { purgeTenant } from '../test/purgeTenant.js';
import { installTestDatabaseEnv } from './testDatabase.js';
import { deletionOrder } from '../../db/deletionOrder.js';

const localUrl = 'postgresql://user:pass@127.0.0.1:5432/shadow_ledger_test';
const neonUrl = 'postgresql://user:pass@ep-example.eu-central-1.aws.neon.tech/neondb?sslmode=require';

afterEach(() => {
  delete process.env.TEST_DATABASE_URL;
  delete process.env.E2E_DATABASE_URL;
  installTestDatabaseEnv();
});

describe('neon host guard', () => {
  it('recognises neon hosts and leaves other hosts alone', () => {
    expect(isNeonHost('ep-plain.eu-central-1.aws.neon.tech')).toBe(true);
    expect(isNeonHost('neon.tech')).toBe(true);
    expect(isNeonHost('neon.tech.example.com')).toBe(false);
    expect(isNeonHost('127.0.0.1')).toBe(false);
  });

  it('refuses a neon connection string and accepts a local one', () => {
    expect(() => assertNotNeonHost(neonUrl, 'TEST_DATABASE_URL')).toThrow(/neon\.tech/);
    expect(() => assertNotNeonHost(localUrl, 'TEST_DATABASE_URL')).not.toThrow();
  });

  it('refuses to point DATABASE_URL at Neon when TEST_DATABASE_URL is a Neon host', () => {
    process.env.TEST_DATABASE_URL = neonUrl;
    expect(() => installTestDatabaseEnv()).toThrow(/TEST_DATABASE_URL/);
  });

  it('points the app pool at TEST_APP_DATABASE_URL and keeps the owner for migrations', () => {
    process.env.DATABASE_URL = neonUrl;
    process.env.APP_DATABASE_URL = neonUrl;
    process.env.TEST_DATABASE_URL = localUrl;
    process.env.TEST_APP_DATABASE_URL = 'postgresql://shadow_app:secret@127.0.0.1:5432/shadow_test';
    installTestDatabaseEnv();
    expect(process.env.MIGRATION_DATABASE_URL).toBe(localUrl);
    expect(process.env.APP_DATABASE_URL).toBe('postgresql://shadow_app:secret@127.0.0.1:5432/shadow_test');
    expect(process.env.DATABASE_URL).toBe(process.env.APP_DATABASE_URL);
    delete process.env.TEST_APP_DATABASE_URL;
  });

  it('uses only TEST_DATABASE_URL and blanks a Neon DATABASE_URL', () => {
    process.env.DATABASE_URL = neonUrl;
    process.env.APP_DATABASE_URL = neonUrl;
    process.env.MIGRATION_DATABASE_URL = neonUrl;
    process.env.PGHOST = 'ep-example.eu-central-1.aws.neon.tech';
    process.env.TEST_DATABASE_URL = localUrl;
    installTestDatabaseEnv();
    expect(process.env.DATABASE_URL).toBe(localUrl);
    expect(process.env.APP_DATABASE_URL).toBeUndefined();
    expect(process.env.MIGRATION_DATABASE_URL).toBe(localUrl);
    expect(process.env.PGHOST).toBe('');
    expect(process.env.DATABASE_URL).not.toContain('neon.tech');
  });

  it('drops a Neon DATABASE_URL when no test database is configured', () => {
    delete process.env.TEST_DATABASE_URL;
    process.env.DATABASE_URL = neonUrl;
    process.env.PGHOST = 'ep-example.eu-central-1.aws.neon.tech';
    installTestDatabaseEnv();
    expect(process.env.DATABASE_URL).toBe('');
    expect(process.env.MIGRATION_DATABASE_URL).toBe('');
    expect(process.env.PGHOST).toBe('');
  });
});

describe('deletion order', () => {
  it('deletes commission lines before deals, and deals before clients', () => {
    const order = deletionOrder(
      ['clients', 'deals', 'commission_lines', 'client_assets', 'tasks'],
      [
        { child: 'commission_lines', parent: 'deals' },
        { child: 'deals', parent: 'clients' },
        { child: 'deals', parent: 'client_assets' },
        { child: 'client_assets', parent: 'clients' },
        { child: 'tasks', parent: 'clients' },
        { child: 'tasks', parent: 'client_assets' },
        { child: 'commission_lines', parent: 'commission_lines' },
      ],
    );
    expect(order.indexOf('commission_lines')).toBeLessThan(order.indexOf('deals'));
    expect(order.indexOf('deals')).toBeLessThan(order.indexOf('client_assets'));
    expect(order.indexOf('client_assets')).toBeLessThan(order.indexOf('clients'));
    expect(order.indexOf('tasks')).toBeLessThan(order.indexOf('clients'));
  });
});

describe('local database guard for destructive helpers', () => {
  it('accepts only this machine and refuses neon or any other host', () => {
    expect(() => assertLocalDatabase(localUrl, 'X')).not.toThrow();
    expect(() => assertLocalDatabase('postgres://postgres:postgres@localhost:5432/advisor_test', 'X')).not.toThrow();
    expect(() => assertLocalDatabase('postgresql:///shadow_test?host=/tmp', 'X')).not.toThrow();
    expect(() => assertLocalDatabase(neonUrl, 'X')).toThrow(/neon\.tech/);
    expect(() => assertLocalDatabase('postgresql://u:p@db.example.com:5432/shadow_test', 'X')).toThrow(/not local/);
    expect(() => assertLocalDatabase('postgresql://u:p@localhost/x?host=db.example.com', 'X')).toThrow(/not local/);
    expect(() => assertLocalDatabase(undefined, 'X')).toThrow(/required/);
  });

  it('makes purgeTenant refuse a non-local owner database before connecting', async () => {
    const saved = { migration: process.env.MIGRATION_DATABASE_URL, test: process.env.TEST_DATABASE_URL };
    try {
      process.env.MIGRATION_DATABASE_URL = neonUrl;
      await expect(purgeTenant('00000000-0000-4000-8000-000000000000')).rejects.toThrow(/neon\.tech/);
      process.env.MIGRATION_DATABASE_URL = 'postgresql://u:p@db.example.com:5432/shadow_test';
      await expect(purgeTenant('00000000-0000-4000-8000-000000000000')).rejects.toThrow(/not local/);
    } finally {
      if (saved.migration === undefined) delete process.env.MIGRATION_DATABASE_URL;
      else process.env.MIGRATION_DATABASE_URL = saved.migration;
      if (saved.test !== undefined) process.env.TEST_DATABASE_URL = saved.test;
    }
  });

  it('keeps purgeTenant and the e2e cleanup scripts out of every npm script', () => {
    for (const file of ['package.json', '../frontend/package.json']) {
      const scripts = Object.values((JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')) as { scripts: Record<string, string> }).scripts);
      expect(scripts.filter((script) => /purgeTenant|src\/test\/|e2eDelete/.test(script))).toEqual([]);
    }
  });
});
