import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRoot = path.join(backendRoot, 'dist');
const port = 3997;
const tsImport = /from\s+['"][^'"]+\.ts['"]/;

async function walkJs(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walkJs(full)));
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function assertCompiledModules() {
  const required = [
    'dist/shared/explanations.js',
    'dist/shared/labels.js',
    'dist/shared/refuseNeon.js',
    'dist/backend/src/server.js',
    'dist/backend/src/vercelHandler.js',
    'dist/backend/src/modules/assets/assets.service.js',
  ];
  for (const relative of required) {
    try {
      await readFile(path.join(backendRoot, relative));
    } catch {
      fail(`check:build: missing ${relative}. The production build did not emit shared JavaScript.`);
    }
  }

  const offenders = [];
  for (const file of await walkJs(distRoot)) {
    const source = await readFile(file, 'utf8');
    if (tsImport.test(source)) offenders.push(path.relative(backendRoot, file));
  }
  if (offenders.length > 0) {
    fail(`check:build: compiled JavaScript still imports .ts files:\n${offenders.join('\n')}`);
  }
}

function runNode(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: backendRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    child.stdout.on('data', (chunk) => {
      logs += chunk;
    });
    child.stderr.on('data', (chunk) => {
      logs += chunk;
    });
    child.on('exit', (code) => resolve({ code, logs }));
  });
}

function stop(child) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function bootServer() {
  const child = spawn(process.execPath, ['dist/backend/src/server.js'], {
    cwd: backendRoot,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk;
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk;
  });

  try {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null) {
        fail(`check:build: compiled server exited ${child.exitCode}\n${logs}`);
      }
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`);
        const body = await response.json();
        if (response.status !== 200 || body?.ok !== true) {
          fail(`check:build: GET /health returned ${response.status} ${JSON.stringify(body)}\n${logs}`);
        }
        console.log(`check:build: GET /health 200 on port ${port}`);
        return;
      } catch (error) {
        if (child.exitCode !== null) {
          fail(`check:build: compiled server exited ${child.exitCode}\n${logs}`);
        }
        const message = error instanceof Error ? error.message : String(error);
        if (attempt === 39) fail(`check:build: server did not serve /health (${message})\n${logs}`);
        await delay(150);
      }
    }
  } finally {
    if (child.exitCode === null) await stop(child);
  }
}

const entry = await runNode(['api/index.js'], process.env);
if (entry.code !== 0 || entry.logs.includes('ERR_MODULE_NOT_FOUND')) {
  fail(`check:build: Vercel entry api/index.js failed to load\n${entry.logs}`);
}

await assertCompiledModules();
await bootServer();
console.log('check:build: ok');
