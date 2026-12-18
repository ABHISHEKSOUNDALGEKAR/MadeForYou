import { EMPTY_TREE } from '../git.js';
import { baseOf } from '../util.js';

// Project plumbing (manifests, lockfiles, dotfiles, build files) is covered by the other sections.
const PLUMBING = /^\.|(^|[.-])lock(file)?(\.\w+)?$|\.lock$|\.(md|txt|toml|ya?ml|json|lock|sum|xml|gradle|kts|cfg|ini|mod)$|^(Makefile|GNUmakefile|justfile|Dockerfile|Containerfile|Gemfile|Pipfile|Podfile|Jenkinsfile|LICENSE)$/i;

/**
 * "Your code": files you have been working on that someone else changed in this range.
 * Uses the email this clone commits with, so it only runs on your machine (not in CI).
 */
export default {
  id: 'yours',
  detect(ctx) {
    if (ctx.options.local === false || ctx.options.yours === false) return [];
    const { repo } = ctx;
    const from = ctx.range && ctx.range.from;
    if (!from || from === EMPTY_TREE || !repo.userEmail) return [];
    const me = repo.userEmail();
    if (!me) return [];
    const mine = repo.filesBy(me, from);
    if (!mine.size) return [];
    const byFile = repo.authorsByFile(from, ctx.range.to);
    const items = [];
    for (const c of ctx.changes) {
      if (!mine.has(c.oldPath) && !mine.has(c.path)) continue;
      if (PLUMBING.test(baseOf(c.path)) || /(^|\/)(migrations?|migrate)\//.test(c.path)) continue;
      const people = [...(byFile.get(c.path) || byFile.get(c.oldPath) || new Map())].filter(([email]) => email !== me).map(([, name]) => name);
      if (!people.length) continue;
      items.push({ kind: c.status === 'D' ? 'remove' : c.status === 'R' ? 'change' : 'change', text: c.status === 'R' ? `${c.oldPath} → ${c.path}` : c.path, note: `by ${[...new Set(people)].join(', ')}` });
    }
    if (!items.length) return [];
    return [{ category: 'Your code', title: `others changed ${items.length === 1 ? 'a file' : `${items.length} files`} you work on`, summary: 'worth a look before you keep going', level: 'info', items, commands: [] }];
  },
};
