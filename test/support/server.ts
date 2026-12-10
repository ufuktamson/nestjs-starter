import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto'; // @module auth
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';

/** Production settings for the built server; modules add what production requires of them. */
export function productionEnv(): Record<string, string> {
  return {
    NODE_ENV: 'production',
    LOG_LEVEL: 'info',
    LOG_FORMAT: 'json',
    JWT_ACCESS_SECRET: randomBytes(32).toString('base64url'), // @module auth
  };
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  return address.port;
}

/** How the process ended: an exit code, or the signal that ended it. */
export interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface RunningServer {
  url: string;
  output: () => string;
  errors: () => string;
  /** Sends SIGTERM and resolves when the process has ended. */
  stop: () => Promise<Exit>;
}

/** Starts `dist/src/main.js` the way `npm start` does (telemetry preloaded with --import). */
export function launch(env: Record<string, string>): {
  child: ChildProcess;
  exited: Promise<Exit>;
  output: () => string;
  errors: () => string;
} {
  if (!existsSync('dist/src/main.js')) {
    throw new Error('dist/ is missing: npm run test:e2e builds it first.');
  }
  const child = spawn(
    process.execPath,
    [
      '--enable-source-maps',
      '--import',
      './dist/src/instrument.js',
      'dist/src/main.js',
    ],
    { env: { PATH: process.env.PATH ?? '', ...env }, stdio: 'pipe' },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const exited = new Promise<Exit>((resolve) =>
    child.on('exit', (code, signal) => {
      resolve({ code, signal });
    }),
  );
  return { child, exited, output: () => stdout, errors: () => stderr };
}

export async function startServer(
  env: Record<string, string>,
): Promise<RunningServer> {
  const port = await freePort();
  const url = `http://127.0.0.1:${String(port)}`;
  const running = launch({ ...env, PORT: String(port), HOST: '127.0.0.1' });
  const deadline = Date.now() + 20_000;
  let exit: Exit | undefined;
  void running.exited.then((value) => (exit = value));
  for (;;) {
    if (exit !== undefined) {
      throw new Error(
        `server exited (${JSON.stringify(exit)}): ${running.errors()}`,
      );
    }
    const live = await fetch(`${url}/health/live`).catch(() => undefined);
    if (live?.ok) break;
    if (Date.now() > deadline) {
      running.child.kill('SIGKILL');
      throw new Error(`server did not start: ${running.errors()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    url,
    output: running.output,
    errors: running.errors,
    stop: () => {
      running.child.kill('SIGTERM');
      return running.exited;
    },
  };
}

/**
 * A graceful stop: Nest runs its shutdown hooks, then re-raises SIGTERM, so the process ends by
 * that signal; the shutdown deadline would instead exit with code 1.
 */
export const GRACEFUL_STOP: Exit = { code: null, signal: 'SIGTERM' };

/** The server's JSON log lines. */
export function logLines(output: string): Record<string, unknown>[] {
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
