import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export class GitError extends Error {}

/**
 * Thin, cached wrapper around the git CLI for one working tree.
 */
export class Repo {
  constructor(cwd = process.cwd()) {
    this.cwd = cwd;
    this._show = new Map();
    this._tree = new Map();
  }

  run(args, { allowFail = false, input } = {}) {
    const res = spawnSync('git', args, {
      cwd: this.cwd,
      encoding: 'utf8',
      input,
      maxBuffer: 512 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
    });
    if (res.error) {
      if (res.error.code === 'ENOENT') throw new GitError('git is not installed or not on your PATH.');
      throw res.error;
    }
    if (res.status !== 0) {
      if (allowFail) return null;
      throw new GitError((res.stderr || '').trim() || `git ${args.join(' ')} failed`);
    }
    return res.stdout;
  }

  get root() {
    if (!this._root) {
      const out = this.run(['rev-parse', '--show-toplevel'], { allowFail: true });
      if (out == null) throw new GitError('Not inside a git repository.');
      this._root = out.trim();
    }
    return this._root;
  }

  get gitDir() {
    if (!this._gitDir) this._gitDir = this.run(['rev-parse', '--absolute-git-dir']).trim();
    return this._gitDir;
  }

  gitPath(p) {
    const out = this.run(['rev-parse', '--git-path', p]).trim();
    return path.resolve(this.cwd, out);
  }

  /** Resolve a revision to a full commit sha, or null. */
  resolve(rev) {
    if (!rev) return null;
    if (rev === EMPTY_TREE) return EMPTY_TREE;
    const out = this.run(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { allowFail: true });
    return out ? out.trim() : null;
  }

  mergeBase(a, b) {
    const out = this.run(['merge-base', a, b], { allowFail: true });
    return out ? out.trim() : null;
  }

  short(sha) {
    if (sha === EMPTY_TREE) return 'empty';
    return sha.slice(0, 7);
  }

  /** File contents at a revision, or null if it does not exist there. */
  show(rev, file) {
    if (!rev || rev === EMPTY_TREE) return null;
    const key = `${rev}:${file}`;
    if (!this._show.has(key)) this._show.set(key, this.run(['show', key], { allowFail: true }));
    return this._show.get(key);
  }

  /** Set of all file paths that exist at a revision. */
  tree(rev) {
    if (!rev || rev === EMPTY_TREE) return new Set();
    if (!this._tree.has(rev)) {
      const out = this.run(['ls-tree', '-r', '-z', '--name-only', rev]);
      this._tree.set(rev, new Set(out.split('\0').filter(Boolean)));
    }
    return this._tree.get(rev);
  }

  /** Changed files between two trees, with rename detection and file modes. */
  changes(from, to) {
    const out = this.run(['diff', '--raw', '-z', '-M', '--no-abbrev', from, to]);
    const parts = out.split('\0');
    const changes = [];
    let i = 0;
    while (i < parts.length) {
      const meta = parts[i++];
      if (!meta || meta[0] !== ':') continue;
      const [oldMode, newMode, , , statusRaw] = meta.slice(1).split(' ');
      const status = statusRaw[0];
      const oldPath = parts[i++];
      let newPath = oldPath;
      if (status === 'R' || status === 'C') newPath = parts[i++];
      changes.push({ status, path: newPath, oldPath, oldMode, newMode });
    }
    return changes;
  }

  /** Added lines of the diff, grouped per file. Limited to the given pathspecs. */
  addedLines(from, to, pathspecs = []) {
    const out = this.run(['diff', '-U0', '--no-color', '--no-ext-diff', from, to, '--', ...pathspecs], { allowFail: true }) || '';
    const result = [];
    let file = null;
    for (const line of out.split('\n')) {
      if (line.startsWith('+++ ')) {
        file = line.startsWith('+++ b/') ? line.slice(6) : null;
      } else if (file && line.startsWith('+') && !line.startsWith('+++')) {
        result.push({ file, text: line.slice(1), added: true });
      } else if (file && line.startsWith('-') && !line.startsWith('---')) {
        result.push({ file, text: line.slice(1), added: false });
      }
    }
    return result;
  }

  commits(from, to) {
    const range = from === EMPTY_TREE ? [to] : [`${from}..${to}`];
    const out = this.run(['log', '--no-merges', '--format=%H%x1f%an%x1f%at%x1f%s%x1f%b%x1e', ...range], { allowFail: true }) || '';
    return out
      .split('\x1e')
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => {
        const [sha, author, at, subject, body] = r.split('\x1f');
        return { sha, author, date: new Date(Number(at) * 1000), subject, body: body || '' };
      });
  }

  commitDate(rev) {
    if (rev === EMPTY_TREE) return null;
    const out = this.run(['show', '-s', '--format=%at', rev], { allowFail: true });
    return out ? new Date(Number(out.trim()) * 1000) : null;
  }

  /** The email this clone commits with, or null. */
  userEmail() {
    const out = this.run(['config', 'user.email'], { allowFail: true });
    return out ? out.trim().toLowerCase() || null : null;
  }

  /** Files an author touched in their most recent commits reachable from rev. */
  filesBy(email, rev, { limit = 300 } = {}) {
    if (!rev || rev === EMPTY_TREE) return new Set();
    const out = this.run(['log', '--no-merges', `--author=<${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}>`, '-i', '-n', String(limit), '--format=', '--name-only', rev], { allowFail: true }) || '';
    return new Set(out.split('\n').map((l) => l.trim()).filter(Boolean));
  }

  /** For each file changed between two revisions: who changed it (name and email). */
  authorsByFile(from, to) {
    const range = from === EMPTY_TREE ? [to] : [`${from}..${to}`];
    const out = this.run(['log', '--no-merges', '--format=%x1e%ae%x1f%an', '--name-only', ...range], { allowFail: true }) || '';
    const map = new Map();
    for (const rec of out.split('\x1e')) {
      const lines = rec.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      const [email, name] = lines[0].split('\x1f');
      for (const file of lines.slice(1)) {
        if (!map.has(file)) map.set(file, new Map());
        map.get(file).set(email.toLowerCase(), name);
      }
    }
    return map;
  }

  /** Files with local edits (staged, unstaged or untracked), from git status. */
  dirtyFiles() {
    const out = this.run(['status', '--porcelain', '-z', '--untracked-files=normal'], { allowFail: true }) || '';
    const parts = out.split('\0');
    const files = [];
    for (let i = 0; i < parts.length; i++) {
      const rec = parts[i];
      if (!rec) continue;
      files.push(rec.slice(3));
      if (rec[0] === 'R' || rec[0] === 'C') i++; // the next entry is the old name
    }
    return files;
  }

  /** The upstream of the current branch (e.g. origin/main), or null. */
  upstream() {
    const out = this.run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], { allowFail: true });
    return out ? out.trim() || null : null;
  }

  /** The branch other work merges into: origin/HEAD, else main, master, trunk or develop. */
  defaultBranch() {
    const head = this.run(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { allowFail: true });
    if (head && head.trim()) return head.trim();
    for (const b of ['origin/main', 'main', 'origin/master', 'master', 'origin/trunk', 'trunk', 'origin/develop', 'develop']) if (this.resolve(b)) return b;
    return null;
  }

  /** Read a file from the working tree (not from git). */
  readLocal(file) {
    try {
      return fs.readFileSync(path.join(this.root, file), 'utf8');
    } catch {
      return null;
    }
  }

  existsLocal(file) {
    return fs.existsSync(path.join(this.root, file));
  }
}
