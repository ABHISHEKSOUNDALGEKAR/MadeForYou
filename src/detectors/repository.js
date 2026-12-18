import { baseOf } from '../util.js';

const HOOK_MANAGERS = [
  { test: (p) => /^\.pre-commit-config\.ya?ml$/.test(p), run: 'pre-commit install', name: 'pre-commit' },
  { test: (p) => /^(\.?lefthook)(-local)?\.(ya?ml|json|toml)$/.test(p), run: 'npx lefthook install', name: 'lefthook' },
  { test: (p) => p.startsWith('.husky/'), run: null, name: 'husky', note: 'installed automatically on your next package install' },
];

export default {
  id: 'repository',
  detect(ctx) {
    const findings = [];

    // Submodules: pointer moves show up as mode 160000.
    const subs = ctx.changes.filter((c) => c.newMode === '160000' || c.oldMode === '160000');
    const gitmodules = ctx.changes.find((c) => c.path === '.gitmodules');
    if (subs.length || gitmodules) {
      findings.push({
        category: 'Repository',
        title: 'git submodules',
        level: 'action',
        items: subs.length
          ? subs.map((c) => ({ kind: c.oldMode === '000000' ? 'add' : c.newMode === '000000' ? 'remove' : 'up', text: c.path, note: c.oldMode === '000000' ? 'new submodule' : c.newMode === '000000' ? 'removed' : 'moved to a new commit' }))
          : [{ kind: 'change', text: '.gitmodules changed' }],
        commands: [{ run: 'git submodule sync --recursive && git submodule update --init --recursive', cwd: '.' }],
      });
    }

    // Git LFS: new LFS-tracked patterns.
    const attrs = ctx.changes.filter((c) => baseOf(c.path) === '.gitattributes');
    for (const c of attrs) {
      const lfs = (t) => new Set((t || '').split('\n').filter((l) => /filter=lfs/.test(l)).map((l) => l.trim().split(/\s+/)[0]));
      const a = lfs(ctx.show('from', c.oldPath));
      const added = [...lfs(ctx.show('to', c.path))].filter((p) => !a.has(p));
      if (added.length) {
        findings.push({
          category: 'Repository',
          title: 'Git LFS',
          level: 'action',
          items: added.map((p) => ({ kind: 'add', text: `${p} is now stored in LFS` })),
          commands: [{ run: 'git lfs install && git lfs pull', cwd: '.' }],
        });
      }
    }

    // Code owners: who reviews what changed.
    for (const c of ctx.changes.filter((x) => /^(\.github\/|docs\/|\.gitlab\/)?CODEOWNERS$/.test(x.path))) {
      const rules = (t) => new Set((t || '').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter((l) => l && !l.startsWith('#')));
      const a = rules(ctx.show('from', c.oldPath));
      const b = rules(ctx.show('to', c.path));
      const items = [...[...b].filter((r) => !a.has(r)).map((r) => ({ kind: 'add', text: r })), ...[...a].filter((r) => !b.has(r)).map((r) => ({ kind: 'remove', text: r }))];
      if (items.length) findings.push({ category: 'Repository', title: 'code owners', summary: 'who reviews which paths changed', level: 'info', items, commands: [] });
    }

    // Git hook managers.
    for (const hm of HOOK_MANAGERS) {
      const hits = ctx.changes.filter((c) => hm.test(c.path));
      if (!hits.length) continue;
      const isNew = hits.some((c) => c.status === 'A');
      findings.push({
        category: 'Repository',
        title: `${hm.name} git hooks`,
        level: hm.run && isNew ? 'action' : 'info',
        items: hits.map((c) => ({ kind: c.status === 'A' ? 'add' : 'change', text: c.path, note: hm.note })),
        commands: hm.run ? [{ run: hm.run, cwd: '.' }] : [],
      });
    }
    return findings;
  },
};
