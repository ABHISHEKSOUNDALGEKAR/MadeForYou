import { analyze, addFinding } from './analyze.js';
import { GitError } from './git.js';

/**
 * Preview a pull before you pull: what is waiting upstream, what it will ask of you,
 * and which of your own changes it is likely to collide with.
 */
export function previewIncoming(repo, { target, fetch = true, config = {}, options = {}, detectors = [] } = {}) {
  const upstream = target || repo.upstream();
  if (!upstream) throw new GitError('This branch has no upstream. Name one: catchup incoming origin/main');

  let fetched = false;
  if (fetch) {
    const remotes = (repo.run(['remote'], { allowFail: true }) || '').split('\n').map((r) => r.trim()).filter(Boolean);
    const remote = remotes.find((r) => upstream === r || upstream.startsWith(`${r}/`));
    if (remote) fetched = repo.run(['fetch', '--quiet', remote], { allowFail: true }) != null;
  }

  const head = repo.resolve('HEAD');
  const theirs = repo.resolve(upstream);
  if (!theirs) throw new GitError(`Unknown revision: ${upstream}`);
  const count = (range) => Number((repo.run(['rev-list', '--count', range], { allowFail: true }) || '0').trim());
  const behind = count(`HEAD..${theirs}`);
  const ahead = count(`${theirs}..HEAD`);
  const base = repo.mergeBase(head, theirs) || head;

  const label = `${behind} incoming commit${behind === 1 ? '' : 's'} from ${upstream}${ahead ? `, and you are ${ahead} ahead` : ''}`;
  const report = analyze(repo, { from: base, to: theirs, label }, { config, options, detectors });

  // Overlap with your work: committed but not pushed, and not committed at all.
  const incomingFiles = new Set(behind ? repo.changes(base, theirs).flatMap((c) => [c.path, c.oldPath]) : []);
  const committed = ahead ? new Set(repo.changes(base, head).flatMap((c) => [c.path, c.oldPath])) : new Set();
  const dirty = new Set(repo.dirtyFiles());
  const conflicts = [];
  for (const file of new Set([...committed, ...dirty])) {
    if (!incomingFiles.has(file)) continue;
    conflicts.push({ file, committed: committed.has(file), uncommitted: dirty.has(file) });
  }
  conflicts.sort((a, b) => a.file.localeCompare(b.file));

  if (conflicts.length) {
    const blocking = conflicts.some((c) => c.uncommitted);
    addFinding(report, {
      category: 'Heads-up',
      title: `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} you changed ${conflicts.length === 1 ? 'is' : 'are'} also changed upstream`,
      summary: blocking ? 'commit or stash your uncommitted edits before pulling' : 'expect merge conflicts here',
      level: 'warn',
      items: conflicts.map((c) => ({ kind: 'warn', text: c.file, note: [c.committed && 'in your local commits', c.uncommitted && 'uncommitted'].filter(Boolean).join(', '), warn: c.uncommitted })),
      commands: blocking ? [{ label: 'git stash, then git pull, then git stash pop', manual: true }] : [],
      noTruncate: true,
    });
  }

  report.incoming = { upstream, behind, ahead, fetched, conflicts };
  return report;
}
