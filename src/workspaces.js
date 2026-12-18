import { EMPTY_TREE } from './git.js';
import { globToRegExp, dirOf, joinPath, safeJson, matchesAny } from './util.js';
import { parseJsonc } from './parsers.js';

/**
 * Monorepo workspaces, across tools, from the files at one revision:
 * npm / yarn / bun / pnpm workspaces, Lerna, Nx projects, Cargo workspaces, go.work,
 * uv workspaces, Gradle includes and Maven modules.
 *
 * Each workspace: { name, dir, tool, deps: Set<name of another workspace> }
 */

const SKIP = /(^|\/)(node_modules|vendor|target|dist|build|\.git)\//;

function dirsMatching(tree, manifest, patterns) {
  const include = patterns.filter((p) => !p.startsWith('!')).map((p) => globToRegExp(p.replace(/\/+$/, '').replace(/^\.\//, '') || '.'));
  const exclude = patterns.filter((p) => p.startsWith('!')).map((p) => globToRegExp(p.slice(1).replace(/\/+$/, '').replace(/^\.\//, '')));
  const dirs = [];
  for (const f of tree) {
    if (!(f === manifest || f.endsWith(`/${manifest}`)) || SKIP.test(f)) continue;
    const dir = dirOf(f);
    if (dir === '.') continue;
    if (include.some((re) => re.test(dir) && dirDepthOk(re, dir)) && !exclude.some((re) => re.test(dir))) dirs.push(dir);
  }
  return dirs.sort();
}

// A slash-less pattern like "*" or "app" only matches top-level folders, not any folder with that name.
function dirDepthOk(re, dir) {
  return !dir.includes('/') || !re.source.startsWith('(?:^|/)');
}

function yamlList(text, key) {
  if (!text) return [];
  const lines = text.split('\n');
  const i = lines.findIndex((l) => new RegExp(`^${key}:\\s*$`).test(l));
  if (i === -1) {
    const inline = text.match(new RegExp(`^${key}:\\s*\\[([^\\]]*)\\]`, 'm'));
    return inline ? inline[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [];
  }
  const out = [];
  for (const l of lines.slice(i + 1)) {
    if (/^\S/.test(l)) break;
    const m = l.match(/^\s+-\s+["']?([^"'#]+?)["']?\s*(#.*)?$/);
    if (m) out.push(m[1].trim());
  }
  return out;
}

function tomlArray(text, table, key) {
  if (!text) return null;
  const start = text.search(new RegExp(`^\\[${table.replace(/\./g, '\\.')}\\]\\s*$`, 'm'));
  if (start === -1) return null;
  const body = text.slice(start).split(/\n(?=\[)/)[0];
  const m = body.match(new RegExp(`^${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm'));
  if (!m) return [];
  return [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
}

function jsWorkspaces(read, tree) {
  const root = safeJson(read('package.json'));
  let patterns = [];
  let tool = null;
  if (root && root.workspaces) {
    patterns = Array.isArray(root.workspaces) ? root.workspaces : root.workspaces.packages || [];
    tool = 'workspaces';
  }
  const pnpm = yamlList(read('pnpm-workspace.yaml'), 'packages');
  if (pnpm.length) {
    patterns = pnpm;
    tool = 'pnpm';
  }
  const lerna = safeJson(read('lerna.json'));
  if (!patterns.length && lerna && Array.isArray(lerna.packages)) {
    patterns = lerna.packages;
    tool = 'lerna';
  }
  if (!patterns.length) return [];
  const out = [];
  for (const dir of dirsMatching(tree, 'package.json', patterns)) {
    const pkg = safeJson(read(joinPath(dir, 'package.json'))) || {};
    const deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies }));
    out.push({ name: pkg.name || dir, dir, tool, rawDeps: deps });
  }
  return out;
}

function nxProjects(read, tree) {
  const out = [];
  for (const f of tree) {
    if (!(f.endsWith('/project.json')) || SKIP.test(f)) continue;
    const json = parseJsonc(read(f));
    if (!json || (!json.name && !json.targets && !json.projectType)) continue;
    const dir = dirOf(f);
    const deps = new Set(Array.isArray(json.implicitDependencies) ? json.implicitDependencies.filter((d) => !String(d).startsWith('!')) : []);
    out.push({ name: json.name || dir, dir, tool: 'nx', rawDeps: deps });
  }
  return out;
}

function cargoWorkspaces(read, tree) {
  const members = tomlArray(read('Cargo.toml'), 'workspace', 'members');
  if (!members || !members.length) return [];
  const exclude = tomlArray(read('Cargo.toml'), 'workspace', 'exclude') || [];
  const out = [];
  for (const dir of dirsMatching(tree, 'Cargo.toml', [...members, ...exclude.map((e) => `!${e}`)])) {
    const text = read(joinPath(dir, 'Cargo.toml')) || '';
    const name = (text.match(/^\[package\][\s\S]*?^name\s*=\s*"([^"]+)"/m) || [])[1] || dir;
    const deps = new Set();
    for (const m of text.matchAll(/^([\w-]+)\s*=\s*\{[^}]*\bpath\s*=\s*"([^"]+)"/gm)) deps.add(`path:${joinPath(dir, m[2])}`);
    for (const m of text.matchAll(/^([\w-]+)(?:\.workspace)?\s*=\s*\{[^}]*\bworkspace\s*=\s*true/gm)) deps.add(m[1]);
    out.push({ name, dir, tool: 'cargo', rawDeps: deps });
  }
  return out;
}

function goWorkspaces(read) {
  const work = read('go.work');
  if (!work) return [];
  const dirs = [];
  for (const m of work.matchAll(/^\s*use\s+\(([\s\S]*?)\)/gm)) dirs.push(...m[1].split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean));
  for (const m of work.matchAll(/^\s*use\s+([^\s(]+)\s*$/gm)) dirs.push(m[1]);
  const out = [];
  for (const raw of dirs) {
    const dir = raw.replace(/^\.\//, '').replace(/\/+$/, '') || '.';
    if (dir === '.') continue;
    const mod = read(joinPath(dir, 'go.mod')) || '';
    const name = (mod.match(/^module\s+(\S+)/m) || [])[1] || dir;
    const deps = new Set([...mod.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w./-]+)\s+v\S+/gm)].map((m) => m[1]));
    out.push({ name, dir, tool: 'go', rawDeps: deps });
  }
  return out;
}

function uvWorkspaces(read, tree) {
  const members = tomlArray(read('pyproject.toml'), 'tool.uv.workspace', 'members');
  if (!members || !members.length) return [];
  const out = [];
  for (const dir of dirsMatching(tree, 'pyproject.toml', members)) {
    const text = read(joinPath(dir, 'pyproject.toml')) || '';
    const name = (text.match(/^name\s*=\s*"([^"]+)"/m) || [])[1] || dir;
    const list = (text.match(/^dependencies\s*=\s*\[([\s\S]*?)\]\s*$/m) || [])[1] || '';
    const deps = new Set([...list.matchAll(/["']([A-Za-z0-9_.-]+)/g)].map((m) => m[1].toLowerCase().replace(/_/g, '-')));
    out.push({ name: name.toLowerCase().replace(/_/g, '-'), dir, tool: 'uv', rawDeps: deps });
  }
  return out;
}

function gradleProjects(read) {
  const text = read('settings.gradle.kts') || read('settings.gradle');
  if (!text) return [];
  const out = [];
  for (const m of text.matchAll(/include\s*\(?([^)\n]+)\)?/g)) {
    for (const p of m[1].matchAll(/["']:?([\w:.-]+)["']/g)) {
      const dir = p[1].replace(/:/g, '/');
      const build = read(joinPath(dir, 'build.gradle.kts')) || read(joinPath(dir, 'build.gradle')) || '';
      const deps = new Set([...build.matchAll(/project\(\s*(?:path\s*=\s*)?["']:([\w:.-]+)["']/g)].map((x) => x[1].replace(/:/g, '/')));
      out.push({ name: dir, dir, tool: 'gradle', rawDeps: deps });
    }
  }
  return out;
}

function mavenModules(read) {
  const text = read('pom.xml');
  if (!text) return [];
  const artifactOf = (pom) => ((pom || '').replace(/<parent>[\s\S]*?<\/parent>/, '').match(/<artifactId>([^<]+)<\/artifactId>/) || [])[1];
  const out = [];
  for (const m of text.matchAll(/<module>([^<]+)<\/module>/g)) {
    const dir = m[1].trim().replace(/\/+$/, '');
    const pom = read(joinPath(dir, 'pom.xml')) || '';
    const deps = new Set([...pom.matchAll(/<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>[\s\S]*?<\/dependency>/g)].map((x) => x[1]));
    out.push({ name: artifactOf(pom) || dir, dir, tool: 'maven', rawDeps: deps });
  }
  return out;
}

/** All workspaces at a revision ('WORKTREE' reads the working tree). */
export function detectWorkspaces(repo, rev) {
  const tree = rev === 'WORKTREE' || rev == null ? repo.tree(repo.resolve('HEAD') || EMPTY_TREE) : repo.tree(rev);
  const read = rev === 'WORKTREE' || rev == null ? (f) => repo.readLocal(f) : (f) => repo.show(rev, f);
  const found = [...jsWorkspaces(read, tree), ...nxProjects(read, tree), ...cargoWorkspaces(read, tree), ...goWorkspaces(read), ...uvWorkspaces(read, tree), ...gradleProjects(read), ...mavenModules(read)];

  // One entry per folder (Nx project.json and package.json often describe the same one).
  const byDir = new Map();
  for (const w of found) {
    if (!byDir.has(w.dir)) byDir.set(w.dir, { ...w, rawDeps: new Set(w.rawDeps) });
    else for (const d of w.rawDeps) byDir.get(w.dir).rawDeps.add(d);
  }
  const list = [...byDir.values()];
  const names = new Map(list.map((w) => [w.name, w]));
  const dirs = new Map(list.map((w) => [w.dir, w]));
  for (const w of list) {
    w.deps = new Set();
    for (const d of w.rawDeps) {
      const target = d.startsWith('path:') ? dirs.get(d.slice(5).split('/').reduce((acc, part) => (part === '..' ? acc.slice(0, -1) : part === '.' ? acc : [...acc, part]), []).join('/')) : names.get(d) || dirs.get(d);
      if (target && target !== w) w.deps.add(target.name);
    }
    delete w.rawDeps;
  }
  return list.sort((a, b) => a.dir.localeCompare(b.dir));
}

/** The workspace that owns a path: the deepest one whose folder contains it. */
export function ownerOf(workspaces, file) {
  let best = null;
  for (const w of workspaces) {
    if ((file === w.dir || file.startsWith(`${w.dir}/`)) && (!best || w.dir.length > best.dir.length)) best = w;
  }
  return best;
}

export const DEFAULT_GLOBAL = [
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'package-lock.json', 'bun.lock', 'bun.lockb', '.yarnrc.yml', '.npmrc',
  'tsconfig.json', 'tsconfig.base.json', 'turbo.json', 'nx.json', 'lerna.json', 'babel.config.js', 'biome.json',
  '.nvmrc', '.node-version', '.tool-versions', 'mise.toml', '.mise.toml',
  'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'rust-toolchain', 'go.work', 'go.work.sum',
  'pyproject.toml', 'uv.lock', 'settings.gradle', 'settings.gradle.kts', 'gradle/libs.versions.toml', 'pom.xml',
];

/**
 * Which workspaces does a set of changed files affect, directly or through their internal dependencies?
 * Returns { workspaces, affected: [{ name, dir, tool, reason, files }], shared: [files that affect everything], unowned: [files] }
 */
export function affectedWorkspaces(workspaces, files, { global = DEFAULT_GLOBAL, ignore = [] } = {}) {
  const direct = new Map();
  const shared = [];
  const unowned = [];
  for (const file of files) {
    if (ignore.length && matchesAny(file, ignore)) continue;
    const owner = ownerOf(workspaces, file);
    if (owner) {
      if (!direct.has(owner.name)) direct.set(owner.name, []);
      direct.get(owner.name).push(file);
    } else if (global.some((g) => (/[*?{]/.test(g) ? globToRegExp(g).test(file) : file === g))) shared.push(file);
    else unowned.push(file);
  }

  const result = new Map();
  if (shared.length) {
    for (const w of workspaces) result.set(w.name, { name: w.name, dir: w.dir, tool: w.tool, reason: `shared file changed: ${shared[0]}${shared.length > 1 ? ` (+${shared.length - 1})` : ''}`, files: direct.get(w.name) || [] });
  }
  for (const [name, fileList] of direct) {
    const w = workspaces.find((x) => x.name === name);
    result.set(name, { name, dir: w.dir, tool: w.tool, reason: 'changed', files: fileList });
  }
  // Walk dependents (reverse edges), breadth first, so the reason names the closest cause.
  const dependents = new Map(workspaces.map((w) => [w.name, []]));
  for (const w of workspaces) for (const d of w.deps) dependents.get(d) && dependents.get(d).push(w);
  const queue = [...direct.keys()];
  while (queue.length) {
    const name = queue.shift();
    for (const dep of dependents.get(name) || []) {
      if (result.has(dep.name)) continue;
      result.set(dep.name, { name: dep.name, dir: dep.dir, tool: dep.tool, reason: `depends on ${name}`, files: [] });
      queue.push(dep.name);
    }
  }
  // Changed first, then dependents nearest first, then those only hit by shared files.
  const affected = [...result.values()];
  affected.sort((a, b) => rankReason(a) - rankReason(b));
  return { workspaces, affected, shared, unowned };
}

const rankReason = (a) => (a.reason === 'changed' ? 0 : a.reason.startsWith('depends') ? 1 : 2);
