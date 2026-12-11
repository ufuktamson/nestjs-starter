// Small helpers around child processes, Node.js built-ins only.
import { spawn, spawnSync } from 'node:child_process';

import { verbose } from './onboarding.mjs';

/** Runs a command synchronously and returns trimmed stdout; throws with stderr on failure. */
export function run(command, args, options = {}) {
  return runRaw(command, args, options).trim();
}

/** Like run, but returns stdout untouched (leading spaces matter in `git status --porcelain`). */
export function runRaw(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    const error = new Error(
      `${command} ${args.join(' ')} failed (exit ${result.status})\n${output}`,
    );
    error.output = output;
    throw error;
  }
  return result.stdout ?? '';
}

/** Runs a command, streaming its output to a log callback, and resolves with the exit code. */
export function runStreaming(
  command,
  args,
  {
    cwd,
    env,
    log = (line) => {
      if (verbose() || /\bwarn(?:ing)?\b/i.test(line))
        process.stderr.write(line);
    },
  } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: 'pipe',
    });
    let output = '';
    const collect = (chunk) => {
      const text = chunk.toString();
      output += text;
      log(text);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(output);
      else {
        const error = new Error(
          `${command} ${args.join(' ')} failed (exit ${code})`,
        );
        error.output = output;
        reject(error);
      }
    });
  });
}

export const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
export const npxCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx';
