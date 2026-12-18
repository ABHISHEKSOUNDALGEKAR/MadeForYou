import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** A tiny scratch git repository for tests. */
export function scratchRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-test-'));
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_NOSYSTEM: '1',
    HOME: dir,
  };
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const remove = (file) => fs.rmSync(path.join(dir, file));
  const commit = (message = 'change', author) => {
    git('add', '-A');
    if (author) git('-c', `user.name=${author}`, 'commit', '-q', '--allow-empty', '--author', `${author} <${author}@example.com>`, '-m', message);
    else git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
  return { dir, git, write, remove, commit, read, env };
}

export const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

export function runCli(args, cwd, extraEnv = {}) {
  const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'catchup.js');
  return spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', ...extraEnv } });
}
