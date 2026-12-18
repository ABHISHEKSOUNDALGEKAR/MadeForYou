import fs from 'node:fs';
import path from 'node:path';
import { EMPTY_TREE, GitError } from './git.js';

function stateFile(repo) {
  return path.join(repo.gitDir, 'catchup', 'last-seen');
}

export function readLastSeen(repo) {
  try {
    const sha = fs.readFileSync(stateFile(repo), 'utf8').trim();
    return repo.resolve(sha);
  } catch {
    return null;
  }
}

export function saveLastSeen(repo, sha) {
  const file = stateFile(repo);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${sha}\n`);
}

const UNITS = { h: 'hour', d: 'day', w: 'week', m: 'month', y: 'year' };

/** "2w" → "2 weeks ago", "3d" → "3 days ago". Anything else is passed to git as is. */
export function normalizeSince(text) {
  if (text == null) return text;
  const m = String(text).trim().match(/^(\d+)\s*(h|hrs?|hours?|d|days?|w|wks?|weeks?|m|mo|mos|months?|y|yrs?|years?)$/i);
  if (!m) return text;
  const unit = UNITS[m[2][0].toLowerCase()];
  return `${m[1]} ${unit}${m[1] === '1' ? '' : 's'} ago`;
}

export const isDuration = (text) => normalizeSince(text) !== text;

function must(repo, rev) {
  const sha = repo.resolve(rev);
  if (!sha) throw new GitError(`Unknown revision: ${rev}`);
  return sha;
}

/**
 * Work out which two revisions to compare.
 *
 *   catchup                → since you last ran catchup here (or HEAD's previous position)
 *   catchup <rev>          → <rev>..HEAD
 *   catchup a..b           → tree at a vs tree at b
 *   catchup a...b          → merge-base(a, b) vs b (what a pull request introduces)
 *   --since "2 weeks ago"  → the commit HEAD was at on that date
 *   --hook <name> [args]   → the exact range a git hook just moved through
 */
export function resolveRange(repo, { range, since, hook, hookArgs = [] } = {}) {
  const head = repo.resolve('HEAD');
  if (!head) throw new GitError('This repository has no commits yet.');

  if (hook) {
    if (hook === 'post-checkout') {
      const [prev, next, isBranch] = hookArgs;
      if (isBranch !== '1' || !prev || prev === next || /^0+$/.test(prev)) return null;
      return { from: must(repo, prev), to: must(repo, next), label: 'branch switch', auto: true };
    }
    if (hook === 'post-rewrite' && hookArgs[0] !== 'rebase') return null;
    const orig = repo.resolve('ORIG_HEAD') || repo.resolve('HEAD@{1}');
    if (!orig || orig === head) return null;
    return { from: orig, to: head, label: hook === 'post-merge' ? 'pull' : 'rebase', auto: true };
  }

  // A bare duration like "2w" means --since, unless it is also the name of a revision.
  if (range && !since && isDuration(range) && !repo.resolve(range)) {
    since = range;
    range = null;
  }

  if (since) {
    since = normalizeSince(since);
    const out = repo.run(['rev-list', '-1', `--before=${since}`, 'HEAD'], { allowFail: true });
    const from = out && out.trim() ? out.trim() : EMPTY_TREE;
    return { from, to: head, label: `since ${since}` };
  }

  if (range) {
    const three = range.match(/^(.*?)\.\.\.(.*)$/);
    if (three) {
      const a = must(repo, three[1] || 'HEAD');
      const b = must(repo, three[2] || 'HEAD');
      const base = repo.mergeBase(a, b);
      if (!base) throw new GitError(`${three[1]} and ${three[2]} have no common history.`);
      return { from: base, to: b, label: `changes in ${three[2] || 'HEAD'} since it left ${three[1] || 'HEAD'}` };
    }
    const two = range.match(/^(.*?)\.\.(.*)$/);
    if (two) return { from: must(repo, two[1] || 'HEAD'), to: must(repo, two[2] || 'HEAD'), label: range };
    return { from: must(repo, range), to: head, label: `since ${range}` };
  }

  const last = readLastSeen(repo);
  if (last && last !== head) return { from: last, to: head, label: 'since you last caught up', auto: true };
  const prev = repo.resolve('HEAD@{1}');
  if (prev && prev !== head) return { from: prev, to: head, label: 'since HEAD last moved', auto: true };
  const orig = repo.resolve('ORIG_HEAD');
  if (orig && orig !== head) return { from: orig, to: head, label: 'since ORIG_HEAD', auto: true };
  return { from: head, to: head, label: 'nothing to compare', auto: true };
}
