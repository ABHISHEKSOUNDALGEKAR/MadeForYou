import { parseJsonc } from '../parsers.js';
import { baseOf, onPath } from '../util.js';

/**
 * Shared editor setup: recommended extensions, debug and run configurations,
 * workspace settings for VS Code (and its forks), JetBrains IDEs, Zed, Helix, Neovim, Emacs and Sublime.
 */

const kindOf = (c) => (c.status === 'A' ? 'add' : c.status === 'D' ? 'remove' : 'change');

function listDiff(a = [], b = []) {
  const items = [];
  const sa = new Set(a);
  const sb = new Set(b);
  for (const x of sb) if (!sa.has(x)) items.push({ kind: 'add', text: x });
  for (const x of sa) if (!sb.has(x)) items.push({ kind: 'remove', text: x });
  return items;
}

const names = (json, key, field) => ((json && Array.isArray(json[key]) ? json[key] : []).map((x) => x && x[field]).filter(Boolean));

const OTHER_EDITORS = [
  [/^\.zed\//, 'Zed'],
  [/^\.helix\//, 'Helix'],
  [/^(\.nvim\.lua|\.nvimrc|\.exrc|\.lazy\.lua)$/, 'Neovim'],
  [/^\.dir-locals(-2)?\.el$/, 'Emacs'],
  [/\.sublime-project$/, 'Sublime Text'],
  [/^\.fleet\//, 'Fleet'],
];

export default {
  id: 'editor',
  detect(ctx) {
    const findings = [];
    const settings = [];

    for (const c of ctx.changes) {
      const p = c.path;
      const base = baseOf(p);

      // VS Code (and compatible editors): recommended extensions.
      if (/(^|\/)\.vscode\/extensions\.json$/.test(p)) {
        const a = parseJsonc(ctx.show('from', c.oldPath)) || {};
        const b = parseJsonc(ctx.show('to', p)) || {};
        const items = listDiff(a.recommendations, b.recommendations);
        for (const it of listDiff(a.unwantedRecommendations, b.unwantedRecommendations)) items.push({ ...it, kind: it.kind === 'add' ? 'remove' : 'info', note: it.kind === 'add' ? 'now discouraged: consider disabling it' : 'no longer discouraged' });
        const added = items.filter((i) => i.kind === 'add').map((i) => i.text);
        if (!items.length) continue;
        const auto = ctx.options.local !== false && onPath('code');
        findings.push({
          category: 'Editor',
          title: 'recommended VS Code extensions',
          level: added.length ? 'action' : 'info',
          items,
          commands: added.length ? [{ run: `code ${added.map((x) => `--install-extension ${x}`).join(' ')}`, cwd: '.', manual: !auto }] : [],
        });
        continue;
      }
      if (/(^|\/)\.vscode\/launch\.json$/.test(p)) {
        const items = listDiff(names(parseJsonc(ctx.show('from', c.oldPath)), 'configurations', 'name'), names(parseJsonc(ctx.show('to', p)), 'configurations', 'name'));
        findings.push({ category: 'Editor', title: 'VS Code debug configurations', level: 'info', items: items.length ? items : [{ kind: kindOf(c), text: p }], commands: [] });
        continue;
      }
      if (/(^|\/)\.vscode\/tasks\.json$/.test(p)) {
        const items = listDiff(names(parseJsonc(ctx.show('from', c.oldPath)), 'tasks', 'label'), names(parseJsonc(ctx.show('to', p)), 'tasks', 'label'));
        findings.push({ category: 'Editor', title: 'VS Code tasks', level: 'info', items: items.length ? items : [{ kind: kindOf(c), text: p }], commands: [] });
        continue;
      }
      if (/(^|\/)\.vscode\/(settings|mcp)\.json$/.test(p) || /\.code-workspace$/.test(base)) {
        settings.push({ kind: kindOf(c), text: p, note: 'VS Code' });
        continue;
      }

      // JetBrains: shared run configurations and code style.
      const runConfig = p.match(/(^|\/)(\.idea\/runConfigurations\/|\.run\/)([^/]+?)(\.run)?\.xml$/);
      if (runConfig) {
        const name = (ctx.show('to', p) || '').match(/<configuration[^>]*\sname="([^"]+)"/);
        findings.push({ category: 'Editor', title: 'JetBrains run configurations', level: 'info', items: [{ kind: kindOf(c), text: name ? name[1] : runConfig[3] }], commands: [] });
        continue;
      }
      if (/(^|\/)\.idea\/(codeStyles|inspectionProfiles|scopes|fileTemplates)\//.test(p)) {
        settings.push({ kind: kindOf(c), text: p, note: 'JetBrains' });
        continue;
      }
      const other = OTHER_EDITORS.find(([re]) => re.test(p));
      if (other) settings.push({ kind: kindOf(c), text: p, note: other[1] });
    }

    // Merge run-config findings into one.
    const merged = [];
    for (const f of findings) {
      const m = merged.find((x) => x.title === f.title);
      if (m) m.items.push(...f.items);
      else merged.push(f);
    }
    if (settings.length) merged.push({ category: 'Editor', title: 'shared editor settings', level: 'info', items: settings, commands: [{ label: 'reload your editor window to pick them up', manual: true }] });

    // direnv: a changed .envrc is blocked until you allow it (and worth reading first).
    for (const c of ctx.changes.filter((x) => baseOf(x.path) === '.envrc' && x.status !== 'D')) {
      const dir = c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '.';
      merged.push({
        category: 'Environment',
        title: `direnv (${c.path})`,
        summary: 'direnv blocks a changed .envrc until you allow it: read it first',
        level: 'action',
        items: [{ kind: kindOf(c), text: c.path }],
        commands: [{ run: 'direnv allow', cwd: dir, manual: true }],
      });
    }
    return merged;
  },
};
