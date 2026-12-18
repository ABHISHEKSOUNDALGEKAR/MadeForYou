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
import frameworks from './detectors/frameworks.js';
import editor from './detectors/editor.js';
import yours from './detectors/yours.js';
import { matchesAny } from './util.js';
import { detectWorkspaces, ownerOf } from './workspaces.js';

export const DETECTORS = [runtime, node, ecosystems, env, database, frameworks, containers, repository, editor, commits, yours, tooling, custom];

export const CATEGORY_ORDER = ['Runtime', 'Dependencies', 'Environment', 'Database', 'Code generation', 'Frameworks', 'Containers', 'Repository', 'Project rules', 'Heads-up', 'Your code', 'Editor', 'Scripts & tasks', 'Tooling'];

/**
 * Run every detector over the change between two revisions and build a report.
 */
export function analyze(repo, { from, to, label }, { config = {}, options = {}, detectors = [] } = {}) {
  const ignore = config.ignore || [];
  let changes = repo.changes(from, to).filter((c) => !ignore.length || !matchesAny(c.path, ignore));

  // Monorepos: which workspaces changed, and optionally focus on some of them.
  let workspaces = [];
  try {
    workspaces = detectWorkspaces(repo, to);
  } catch {
    workspaces = [];
  }
  const scope = resolveScope(workspaces, options.scope || config.scope);
  const totalFiles = changes.length;
  if (scope.length) {
    // Keep what is inside the focus, plus shared files that no workspace owns (root lockfiles, CI, ...).
    changes = changes.filter((c) => scope.some((d) => c.path === d || c.path.startsWith(`${d}/`)) || !ownerOf(workspaces, c.path));
  }
  const touched = [...new Set(changes.map((c) => ownerOf(workspaces, c.path)).filter(Boolean).map((w) => w.name))];
  const commitList = repo.commits(from, to);
  const revs = { from, to };

  const ctx = {
    repo,
    range: { from, to },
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
  for (const d of [...DETECTORS, ...detectors]) {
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
    stats: { commits: commitList.length, authors, files: changes.length, topAreas, workspaces: touched, workspaceCount: workspaces.length, scope: scope.length ? scope : undefined, hiddenByScope: totalFiles - changes.length || undefined },
    findings,
    commands,
    actionCount: findings.filter((f) => f.level === 'action').length,
    warningCount: findings.filter((f) => f.level === 'warn').length,
    errors,
  };
}

/** Turn --scope values (folders or workspace names) into folders. */
export function resolveScope(workspaces, scope) {
  if (!scope) return [];
  const list = (Array.isArray(scope) ? scope : [scope]).flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
  return list.map((s) => {
    const w = workspaces.find((x) => x.name === s);
    return w ? w.dir : s.replace(/^\.\//, '').replace(/\/+$/, '');
  });
}

/** Add a finding to a finished report, keeping category order. */
export function addFinding(report, finding) {
  const rank = (c) => {
    const i = CATEGORY_ORDER.indexOf(c);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  report.findings.push(finding);
  report.findings.sort((a, b) => rank(a.category) - rank(b.category));
  if (finding.level === 'warn') report.warningCount++;
  if (finding.level === 'action') report.actionCount++;
  return report;
}
