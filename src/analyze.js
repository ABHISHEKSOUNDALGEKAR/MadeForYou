import node from './detectors/node.js';
import ecosystems from './detectors/ecosystems.js';
import env from './detectors/env.js';
import runtime from './detectors/runtime.js';
import database from './detectors/database.js';
import containers from './detectors/containers.js';
import repository from './detectors/repository.js';
import commits from './detectors/commits.js';
import tooling from './detectors/tooling.js';
import custom from './detectors/custom.js';
import { matchesAny } from './util.js';

export const DETECTORS = [runtime, node, ecosystems, env, database, containers, repository, commits, tooling, custom];

export const CATEGORY_ORDER = ['Runtime', 'Dependencies', 'Environment', 'Database', 'Code generation', 'Containers', 'Repository', 'Project rules', 'Heads-up', 'Scripts & tasks', 'Tooling'];

/**
 * Run every detector over the change between two revisions and build a report.
 */
export function analyze(repo, { from, to, label }, { config = {}, options = {} } = {}) {
  const ignore = config.ignore || [];
  const changes = repo.changes(from, to).filter((c) => !ignore.length || !matchesAny(c.path, ignore));
  const commitList = repo.commits(from, to);
  const revs = { from, to };

  const ctx = {
    repo,
    root: repo.root,
    config,
    options,
    changes,
    commits: commitList,
    show: (side, file) => repo.show(revs[side], file),
    existsAt: (side, file) => repo.tree(revs[side]).has(file),
    tree: (side) => repo.tree(revs[side]),
    readLocal: (file) => repo.readLocal(file),
    existsLocal: (file) => repo.existsLocal(file),
    addedLines: (pathspecs) => repo.addedLines(from, to, pathspecs),
  };

  const disabled = new Set(config.disable || []);
  const findings = [];
  const errors = [];
  for (const d of DETECTORS) {
    if (disabled.has(d.id)) continue;
    try {
      findings.push(...d.detect(ctx));
    } catch (err) {
      errors.push({ detector: d.id, message: err.message });
    }
  }
  const rank = (c) => {
    const i = CATEGORY_ORDER.indexOf(c);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  findings.sort((a, b) => rank(a.category) - rank(b.category));

  // Deduplicate commands across findings, preserving order.
  const seen = new Set();
  const commands = [];
  for (const f of findings) {
    for (const cmd of f.commands || []) {
      const key = cmd.run ? `${cmd.cwd || '.'}::${cmd.run}` : `label::${cmd.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      commands.push(cmd);
    }
  }

  // Where did most of the change happen?
  const areas = new Map();
  for (const c of changes) {
    const parts = c.path.split('/');
    const area = parts.length > 2 && ['src', 'packages', 'apps', 'services', 'lib', 'libs', 'modules'].includes(parts[0]) ? `${parts[0]}/${parts[1]}` : parts.length > 1 ? parts[0] : '(root)';
    areas.set(area, (areas.get(area) || 0) + 1);
  }
  const topAreas = [...areas].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, count]) => ({ name, count }));

  const authors = [...new Set(commitList.map((c) => c.author))];
  return {
    from,
    to,
    fromShort: repo.short(from),
    toShort: repo.short(to),
    label,
    fromDate: repo.commitDate(from),
    toDate: repo.commitDate(to),
    stats: { commits: commitList.length, authors, files: changes.length, topAreas },
    findings,
    commands,
    actionCount: findings.filter((f) => f.level === 'action').length,
    warningCount: findings.filter((f) => f.level === 'warn').length,
    errors,
  };
}
