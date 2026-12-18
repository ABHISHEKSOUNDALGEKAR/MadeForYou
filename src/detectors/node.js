import { parseNpmLock } from '../parsers.js';
import { baseOf, dirOf, joinPath, diffVersionMaps, summarizeCounts, safeJson } from '../util.js';

const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];
const LOCK_NAMES = new Set(LOCKFILES.map(([f]) => f));
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

const ignored = (p) => p.includes('node_modules/');

function lockAt(ctx, dir) {
  for (const [file, pm] of LOCKFILES) if (ctx.existsAt('to', joinPath(dir, file))) return { file, pm };
  return null;
}

/** Walk up from dir to the nearest folder that owns a lockfile (workspace root). */
function installRoot(ctx, dir) {
  let d = dir;
  for (;;) {
    const lock = lockAt(ctx, d);
    if (lock) return { dir: d, ...lock };
    if (d === '.') break;
    d = dirOf(d);
  }
  const pkg = safeJson(ctx.show('to', joinPath(dir, 'package.json')));
  const pm = pkg && typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : 'npm';
  return { dir, file: null, pm };
}

function depsOf(pkg) {
  const out = {};
  if (!pkg) return out;
  for (const field of DEP_FIELDS) {
    for (const [name, range] of Object.entries(pkg[field] || {})) {
      out[name] = field === 'dependencies' ? range : `${range}${field === 'devDependencies' ? ' (dev)' : field === 'peerDependencies' ? ' (peer)' : ' (optional)'}`;
    }
  }
  return out;
}

const stripTag = (v) => (v == null ? v : v.replace(/ \((dev|peer|optional)\)$/, ''));

export default {
  id: 'node',
  detect(ctx) {
    const findings = [];
    const relevant = ctx.changes.filter((c) => !ignored(c.path) && (baseOf(c.path) === 'package.json' || LOCK_NAMES.has(baseOf(c.path))));
    if (!relevant.length) return findings;

    // Group changes by the folder where `install` must run.
    const groups = new Map();
    for (const c of relevant) {
      const root = installRoot(ctx, dirOf(c.path));
      const key = root.dir;
      if (!groups.has(key)) groups.set(key, { root, manifests: [], locks: [] });
      (baseOf(c.path) === 'package.json' ? groups.get(key).manifests : groups.get(key).locks).push(c);
    }

    const scriptItems = [];
    for (const { root, manifests, locks } of groups.values()) {
      const items = [];
      let depsChanged = false;
      const summaryCounts = { added: 0, removed: 0, upgraded: 0, downgraded: 0, changed: 0 };

      for (const m of manifests) {
        const before = safeJson(ctx.show('from', m.oldPath));
        const after = safeJson(ctx.show('to', m.path));
        const prefix = dirOf(m.path) !== root.dir ? `${dirOf(m.path)}: ` : '';
        const { items: depItems, counts } = diffVersionMaps(depsOf(before), depsOf(after), { label: (n) => `${prefix}${n}` });
        if (depItems.length) depsChanged = true;
        for (const k of Object.keys(counts)) summaryCounts[k] += counts[k];
        // Keep the dev/peer tag only once, at the end.
        for (const it of depItems) {
          const tag = it.text.match(/ \((dev|peer|optional)\)/);
          it.text = it.text.replace(/ \((dev|peer|optional)\)/g, '') + (tag ? ` (${tag[1]})` : '');
          items.push(it);
        }
        // Scripts: new / changed / removed.
        const s0 = (before && before.scripts) || {};
        const s1 = (after && after.scripts) || {};
        const run = root.pm === 'npm' ? 'npm run' : root.pm;
        for (const name of Object.keys(s1)) {
          if (!(name in s0)) scriptItems.push({ kind: 'add', text: `${prefix}${run} ${name}`, note: s1[name] });
          else if (s0[name] !== s1[name]) scriptItems.push({ kind: 'change', text: `${prefix}${run} ${name}`, note: `now: ${s1[name]}` });
        }
        for (const name of Object.keys(s0)) if (!(name in s1)) scriptItems.push({ kind: 'remove', text: `${prefix}${run} ${name}` });
      }

      if (!depsChanged && locks.length) {
        const lock = locks[0];
        if (baseOf(lock.path) === 'package-lock.json') {
          const { counts } = diffVersionMaps(parseNpmLock(ctx.show('from', lock.oldPath)) || {}, parseNpmLock(ctx.show('to', lock.path)) || {});
          const s = summarizeCounts(counts);
          items.push({ kind: 'info', text: s ? `lockfile: ${s} (transitive)` : 'lockfile updated' });
        } else {
          items.push({ kind: 'info', text: `${baseOf(lock.path)} updated` });
        }
        depsChanged = true;
      }

      if (!depsChanged) continue;
      const lockGone = locks.some((l) => l.status === 'D');
      findings.push({
        category: 'Dependencies',
        title: `${root.pm} packages`,
        scope: root.dir,
        summary: summarizeCounts(summaryCounts) || undefined,
        level: 'action',
        items,
        commands: [{ run: `${root.pm} install`, cwd: root.dir, why: lockGone ? 'lockfile was removed' : undefined }],
      });
    }

    if (scriptItems.length) {
      findings.push({ category: 'Scripts & tasks', title: 'package.json scripts', level: 'info', items: scriptItems, commands: [] });
    }
    return findings;
  },
};
