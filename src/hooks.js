import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const START = '# >>> catchup >>>';
const END = '# <<< catchup <<<';
export const HOOKS = ['post-merge', 'post-checkout', 'post-rewrite'];

const cliPath = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'catchup.js');

function block(hook) {
  const cli = cliPath();
  return [
    START,
    '# Prints what changed and what to run after you pull, rebase or switch branches.',
    '# Remove with: catchup hook uninstall',
    'if command -v catchup >/dev/null 2>&1; then',
    `  catchup --hook=${hook} "$@" || true`,
    `elif [ -f "${cli}" ] && command -v node >/dev/null 2>&1; then`,
    `  node "${cli}" --hook=${hook} "$@" || true`,
    'fi',
    END,
  ].join('\n');
}

function stripBlock(text) {
  const re = new RegExp(`\\n?${START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`, 'g');
  return text.replace(re, '\n');
}

export function installHooks(repo) {
  const dir = repo.gitPath('hooks');
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  for (const hook of HOOKS) {
    const file = path.join(dir, hook);
    let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '#!/bin/sh\n';
    text = stripBlock(text).replace(/\n+$/, '');
    if (!text.startsWith('#!')) text = `#!/bin/sh\n${text}`;
    fs.writeFileSync(file, `${text}\n\n${block(hook)}\n`);
    fs.chmodSync(file, 0o755);
    written.push(file);
  }
  return { dir, written };
}

export function uninstallHooks(repo) {
  const dir = repo.gitPath('hooks');
  const removed = [];
  for (const hook of HOOKS) {
    const file = path.join(dir, hook);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes(START)) continue;
    const rest = stripBlock(text).replace(/\n+$/, '\n');
    if (/^#![^\n]*\n\s*$/.test(rest) || !rest.trim()) fs.unlinkSync(file);
    else fs.writeFileSync(file, rest);
    removed.push(file);
  }
  return { dir, removed };
}
