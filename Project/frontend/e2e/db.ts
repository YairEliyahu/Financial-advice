import { spawn } from 'node:child_process';
import path from 'node:path';
import { assertNotNeonHost } from '../../shared/refuseNeon';

const backend = path.resolve(process.cwd(), '../backend');
const tsx = path.join(backend, 'node_modules/tsx/dist/cli.mjs');

export function runDatabaseScript(script: string, args: string[] = []): Promise<void> {
  const connection = process.env.E2E_DATABASE_URL;
  if (!connection) {
    throw new Error('E2E_DATABASE_URL is required');
  }
  assertNotNeonHost(connection, 'E2E_DATABASE_URL');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsx, script, ...args], {
      cwd: backend,
      env: { ...process.env, E2E_DATABASE_URL: connection, DEMO_DATABASE_URL: connection },
      stdio: 'inherit',
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} exited with code ${code}`));
    });
  });
}
