import fs from 'node:fs';
import path from 'node:path';

export const posix = path.posix;

export const dirOf = (file) => {
  const d = posix.dirname(file);
  return d === '' ? '.' : d;
};

export const baseOf = (file) => posix.basename(file);

export const joinPath = (dir, file) => (dir === '.' ? file : `${dir}/${file}`);

/** Convert a small glob (**, *, ?, {a,b}) to a RegExp matching repo-relative paths. */
export function globToRegExp(glob) {
  let re = '';
  let i = 0;
  const g = glob.replace(/^\.\//, '');
  while (i < g.length) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 3;
        } else {
          re += '.*';
          i += 2;
        }
      } else {
        re += '[^/]*';
        i += 1;
      }
    } else if (c === '?') {
      re += '[^/]';
      i += 1;
    } else if (c === '{') {
      const end = g.indexOf('}', i);
      if (end === -1) {
        re += '\\{';
        i += 1;
      } else {
        const alts = g.slice(i + 1, end).split(',').map((a) => a.replace(/[.+^$()|[\]\\]/g, '\\$&'));
        re += `(?:${alts.join('|')})`;
        i = end + 1;
      }
    } else {
      re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  // A glob without a slash matches the basename anywhere, like .gitignore does.
  if (!g.includes('/')) return new RegExp(`(?:^|/)${re}$`);
  return new RegExp(`^${re}$`);
}

export const matchesAny = (file, globs) => globs.some((g) => globToRegExp(g).test(file));

/** Pull the leading numeric version out of a range like "^18.2.0" or "~=1.4". */
export function parseVersion(v) {
  if (v == null) return null;
  const m = String(v).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** Is a → b a semver-major jump? (0.x minors count as major, like npm does.) */
export function isMajorBump(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return false;
  if (x[0] !== y[0]) return true;
  return x[0] === 0 && x[1] !== y[1];
}

/**
 * Diff two name→version maps into display items.
 * Returns { items, counts } with majors and removals sorted first.
 */
export function diffVersionMaps(before = {}, after = {}, { label = (n) => n } = {}) {
  const items = [];
  const counts = { added: 0, removed: 0, upgraded: 0, downgraded: 0, changed: 0 };
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const name of [...names].sort()) {
    const a = before[name];
    const b = after[name];
    if (a === b) continue;
    if (a == null) {
      counts.added++;
      items.push({ kind: 'add', text: `${label(name)} ${b}`.trim(), rank: 2 });
    } else if (b == null) {
      counts.removed++;
      items.push({ kind: 'remove', text: label(name), rank: 1 });
    } else {
      const cmp = compareVersions(a, b);
      const major = isMajorBump(a, b);
      if (cmp < 0) counts.upgraded++;
      else if (cmp > 0) counts.downgraded++;
      else counts.changed++;
      items.push({
        kind: cmp > 0 ? 'down' : cmp < 0 ? 'up' : 'change',
        text: `${label(name)} ${a} → ${b}`,
        note: major ? 'major' : undefined,
        rank: major ? 0 : 3,
      });
    }
  }
  items.sort((p, q) => p.rank - q.rank);
  return { items: items.map(({ rank, ...rest }) => rest), counts };
}

export function summarizeCounts(counts) {
  const parts = [];
  if (counts.added) parts.push(`${counts.added} added`);
  if (counts.upgraded) parts.push(`${counts.upgraded} upgraded`);
  if (counts.downgraded) parts.push(`${counts.downgraded} downgraded`);
  if (counts.changed) parts.push(`${counts.changed} changed`);
  if (counts.removed) parts.push(`${counts.removed} removed`);
  return parts.join(' · ');
}

export function safeJson(text) {
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function plural(n, word, pluralWord = `${word}s`) {
  return `${n} ${n === 1 ? word : pluralWord}`;
}

export function relativeTime(from, to = new Date()) {
  const s = Math.max(0, (to - from) / 1000);
  const units = [
    ['year', 365 * 86400],
    ['month', 30 * 86400],
    ['week', 7 * 86400],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [name, secs] of units) {
    if (s >= secs) return plural(Math.floor(s / secs), name);
  }
  return 'moments';
}

/** Turn a command + working directory into something a person can paste. */
export function displayCommand(cmd) {
  if (!cmd.cwd || cmd.cwd === '.') return cmd.run;
  return `(cd ${cmd.cwd} && ${cmd.run})`;
}

/** Is an executable with this name on the PATH? (No process is started.) */
export function onPath(bin, env = process.env) {
  const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      try {
        const st = fs.statSync(path.join(dir, bin + ext));
        if (st.isFile()) return true;
      } catch {
        // keep looking
      }
    }
  }
  return false;
}
