import { EMPTY_TREE } from './git.js';

/**
 * catchup digest: the story of a stretch of history, for people coming back
 * from a holiday, a long branch, or another project.
 *
 * What shipped, what got fixed, who worked where, which releases went out and
 * which files moved, all from git alone.
 */

const CONVENTIONAL = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.+)$/;
const GROUPS = [
  { id: 'new', title: 'New', types: ['feat', 'feature'], words: /^(add|adds|added|introduce|implement|support|new|create|enable)\b/i },
  { id: 'fixed', title: 'Fixed', types: ['fix', 'bugfix', 'hotfix'], words: /^(fix|fixes|fixed|resolve|resolves|correct|patch|repair|prevent)\b/i },
  { id: 'faster', title: 'Faster', types: ['perf'], words: /^(speed up|optimi[sz]e|faster|improve performance)\b/i },
  { id: 'removed', title: 'Removed', types: [], words: /^(remove|removes|removed|drop|drops|delete|deprecate)\b/i },
];
const NOISE = /^(chore|ci|build|style|test|tests|docs|refactor|wip|revert)$/i;
const BOT = /\[bot\]$|\bbot$|^(dependabot|renovate|github-actions)\b/i;

function classify(subject) {
  const m = subject.match(CONVENTIONAL);
  if (m) {
    const type = m[1].toLowerCase();
    const g = GROUPS.find((x) => x.types.includes(type));
    return { group: g ? g.id : NOISE.test(type) ? type.toLowerCase() : 'other', scope: m[2] || null, breaking: !!m[3], text: m[4] };
  }
  const g = GROUPS.find((x) => x.words.test(subject));
  return { group: g ? g.id : 'other', scope: null, breaking: false, text: subject };
}

function areaOf(file) {
  const parts = file.split('/');
  if (parts.length > 2 && ['src', 'packages', 'apps', 'services', 'lib', 'libs', 'modules', 'crates', 'cmd', 'internal'].includes(parts[0])) return `${parts[0]}/${parts[1]}`;
  return parts.length > 1 ? parts[0] : '(root)';
}

function parseNumstat(out) {
  const files = [];
  const parts = out.split('\0');
  let i = 0;
  while (i < parts.length) {
    const head = parts[i++];
    if (!head) continue;
    const m = head.match(/^(-|\d+)\t(-|\d+)\t(.*)$/s);
    if (!m) continue;
    let file = m[3];
    let from = null;
    if (file === '') {
      // A rename: the old and new paths follow as their own fields.
      from = parts[i++];
      file = parts[i++];
    }
    files.push({ path: file, from, added: m[1] === '-' ? 0 : Number(m[1]), removed: m[2] === '-' ? 0 : Number(m[2]), binary: m[1] === '-' });
  }
  return files;
}

export function buildDigest(repo, { from, to }, { maxItems = 8 } = {}) {
  const range = from === EMPTY_TREE ? [to] : [`${from}..${to}`];

  // Commits, with the files each touched, in one pass.
  const log = repo.run(['log', '--no-merges', '--format=%x1e%H%x1f%an%x1f%at%x1f%s', '--name-only', ...range], { allowFail: true }) || '';
  const commits = [];
  for (const chunk of log.split('\x1e')) {
    if (!chunk.trim()) continue;
    const [header, ...rest] = chunk.split('\n');
    const [sha, author, at, subject] = header.split('\x1f');
    commits.push({ sha, author, date: new Date(Number(at) * 1000), subject: subject || '', files: rest.map((s) => s.trim()).filter(Boolean) });
  }
  const merges = Number((repo.run(['rev-list', '--count', '--merges', ...range], { allowFail: true }) || '0').trim()) || 0;

  // Highlights, grouped like release notes.
  const groups = Object.fromEntries(GROUPS.map((g) => [g.id, []]));
  let other = 0;
  let chores = 0;
  const breaking = [];
  for (const c of commits) {
    const k = classify(c.subject);
    const entry = { text: k.text, scope: k.scope, sha: c.sha.slice(0, 7), author: c.author };
    if (k.breaking || /BREAKING[ -]CHANGE/.test(c.subject)) breaking.push(entry);
    else if (groups[k.group]) groups[k.group].push(entry);
    else if (k.group === 'other') other++;
    else chores++;
  }
  const highlights = GROUPS.map((g) => ({ id: g.id, title: g.title, items: groups[g.id] })).filter((g) => g.items.length);

  // People and where they worked.
  const people = new Map();
  for (const c of commits) {
    if (!people.has(c.author)) people.set(c.author, { name: c.author, commits: 0, bot: BOT.test(c.author), areas: new Map() });
    const p = people.get(c.author);
    p.commits++;
    for (const f of c.files) p.areas.set(areaOf(f), (p.areas.get(areaOf(f)) || 0) + 1);
  }
  const peopleList = [...people.values()]
    .sort((a, b) => b.commits - a.commits)
    .map((p) => ({ name: p.name, commits: p.commits, bot: p.bot, areas: [...p.areas].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n) }));

  // Size of the change, by area and by file.
  const numstat = parseNumstat(repo.run(['diff', '--numstat', '-z', '-M', from, to], { allowFail: true }) || '');
  const areas = new Map();
  for (const f of numstat) {
    const a = areaOf(f.path);
    const cur = areas.get(a) || { name: a, files: 0, added: 0, removed: 0 };
    cur.files++;
    cur.added += f.added;
    cur.removed += f.removed;
    areas.set(a, cur);
  }
  const totals = numstat.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });

  // Which files changed most often (not most lines): where the action was.
  const touches = new Map();
  for (const c of commits) for (const f of c.files) touches.set(f, (touches.get(f) || 0) + 1);
  const LOCKY = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|Gemfile\.lock|composer\.lock|CHANGELOG\.md)$/;
  const hotFiles = [...touches]
    .filter(([f, n]) => n > 1 && !LOCKY.test(f))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([path, count]) => ({ path, count }));

  // Structure: renamed files, and new or removed top-level folders.
  const renamed = numstat.filter((f) => f.from).map((f) => ({ from: f.from, to: f.path }));
  const dirsAt = (rev) => {
    const set = new Set();
    for (const f of repo.tree(rev)) {
      const parts = f.split('/');
      if (parts.length > 1) set.add(parts[0]);
      if (parts.length > 2 && ['src', 'packages', 'apps', 'services', 'lib', 'libs', 'modules', 'crates'].includes(parts[0])) set.add(`${parts[0]}/${parts[1]}`);
    }
    return set;
  };
  const before = dirsAt(from);
  const after = dirsAt(to);
  const newDirs = from === EMPTY_TREE ? [] : [...after].filter((d) => !before.has(d)).sort();
  const goneDirs = [...before].filter((d) => !after.has(d)).sort();
  const changes = repo.changes(from, to);
  const fileCounts = { added: changes.filter((c) => c.status === 'A').length, deleted: changes.filter((c) => c.status === 'D').length, modified: changes.filter((c) => c.status === 'M').length, renamed: renamed.length };

  // Releases tagged in this stretch.
  const tagsAt = (rev) => new Set((repo.run(['tag', '--merged', rev], { allowFail: true }) || '').split('\n').filter(Boolean));
  const old = from === EMPTY_TREE ? new Set() : tagsAt(from);
  const tagLines = (repo.run(['for-each-ref', '--merged', to, '--sort=-creatordate', '--format=%(refname:short)%09%(creatordate:unix)', 'refs/tags'], { allowFail: true }) || '').split('\n').filter(Boolean);
  const releases = tagLines
    .map((l) => l.split('\t'))
    .filter(([name]) => !old.has(name))
    .slice(0, maxItems)
    .map(([name, at]) => ({ name, date: new Date(Number(at) * 1000) }));

  return {
    commits: commits.length,
    merges,
    highlights,
    breaking,
    other,
    chores,
    people: peopleList,
    areas: [...areas.values()].sort((a, b) => b.added + b.removed - (a.added + a.removed)).slice(0, 6),
    totals,
    hotFiles,
    files: fileCounts,
    renamed,
    newDirs,
    goneDirs,
    releases,
  };
}
