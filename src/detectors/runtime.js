import { parseToolVersions, parseMiseToml, parseGoDirective } from '../parsers.js';
import { baseOf, safeJson, parseVersion } from '../util.js';

const trim = (t) => (t == null ? null : t.trim().split('\n')[0].trim() || null);

function nodeMismatch(wanted) {
  const want = parseVersion(String(wanted).replace(/^v/, ''));
  const have = parseVersion(process.versions.node);
  if (!want || !have || /lts/i.test(wanted)) return null;
  if (want[0] !== have[0]) return `you're on Node ${process.versions.node}`;
  return null;
}

/** Version pin files: file basename → how to describe and install it. */
const PIN_FILES = {
  '.nvmrc': { tool: 'Node.js', run: 'nvm install', manual: true, mismatch: nodeMismatch },
  '.node-version': { tool: 'Node.js', run: 'fnm use --install-if-missing', manual: true, mismatch: nodeMismatch },
  '.python-version': { tool: 'Python', run: 'pyenv install --skip-existing', manual: true },
  '.ruby-version': { tool: 'Ruby', run: 'rbenv install --skip-existing', manual: true },
  '.java-version': { tool: 'Java', run: 'jenv local', manual: true },
  '.terraform-version': { tool: 'Terraform', run: 'tfenv install', manual: true },
  '.bun-version': { tool: 'Bun', run: 'bun upgrade', manual: true },
  'rust-toolchain': { tool: 'Rust toolchain', run: 'rustup show', manual: false },
  'rust-toolchain.toml': { tool: 'Rust toolchain', run: 'rustup show', manual: false, read: (t) => (t && (t.match(/channel\s*=\s*"([^"]+)"/) || [])[1]) || trim(t) },
  '.sdkmanrc': { tool: 'SDKMAN', run: 'sdk env install', manual: true, read: (t) => t && t.split('\n').filter((l) => /=/.test(l) && !l.startsWith('#')).join(', ') },
};

export default {
  id: 'runtime',
  detect(ctx) {
    const findings = [];
    for (const c of ctx.changes) {
      const base = baseOf(c.path);
      if (/(^|\/)node_modules\//.test(c.path)) continue;

      if (PIN_FILES[base]) {
        const spec = PIN_FILES[base];
        const read = spec.read || trim;
        const a = read(ctx.show('from', c.oldPath));
        const b = read(ctx.show('to', c.path));
        if (a === b) continue;
        const mismatch = spec.mismatch && b && ctx.options.local !== false ? spec.mismatch(b) : null;
        findings.push({
          category: 'Runtime',
          title: `${spec.tool} version (${c.path})`,
          level: 'action',
          items: [{ kind: a ? 'up' : 'add', text: a ? `${spec.tool} ${a} → ${b ?? '(removed)'}` : `${spec.tool} pinned to ${b}`, note: mismatch || undefined, warn: !!mismatch }],
          commands: b ? [{ run: spec.run, cwd: c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '.', manual: spec.manual }] : [],
        });
      }

      if (base === '.tool-versions' || base === 'mise.toml' || base === '.mise.toml') {
        const parse = base === '.tool-versions' ? parseToolVersions : parseMiseToml;
        const a = parse(ctx.show('from', c.oldPath)) || {};
        const b = parse(ctx.show('to', c.path)) || {};
        const items = [];
        for (const tool of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (a[tool] === b[tool]) continue;
          if (!a[tool]) items.push({ kind: 'add', text: `${tool} ${b[tool]}` });
          else if (!b[tool]) items.push({ kind: 'remove', text: tool });
          else items.push({ kind: 'up', text: `${tool} ${a[tool]} → ${b[tool]}`, note: (tool === 'nodejs' || tool === 'node') && ctx.options.local !== false ? nodeMismatch(b[tool]) || undefined : undefined });
        }
        if (!items.length) continue;
        const usesMise = base !== '.tool-versions' || ctx.existsAt('to', 'mise.toml') || ctx.existsAt('to', '.mise.toml');
        findings.push({ category: 'Runtime', title: `tool versions (${c.path})`, level: 'action', items, commands: [{ run: usesMise ? 'mise install' : 'asdf install', cwd: '.', manual: false }] });
      }

      if (base === 'package.json') {
        const p0 = safeJson(ctx.show('from', c.oldPath)) || {};
        const p1 = safeJson(ctx.show('to', c.path)) || {};
        const items = [];
        const commands = [];
        const e0 = p0.engines || {};
        const e1 = p1.engines || {};
        for (const eng of new Set([...Object.keys(e0), ...Object.keys(e1)])) {
          if (e0[eng] === e1[eng]) continue;
          items.push({ kind: e0[eng] ? 'up' : 'add', text: `engines.${eng}: ${e0[eng] ? `${e0[eng]} → ` : ''}${e1[eng] ?? '(removed)'}` });
        }
        const pmShort = (v) => (v ? String(v).replace(/\+sha\d*\..*$/, '') : v);
        if (pmShort(p0.packageManager) !== pmShort(p1.packageManager) && p1.packageManager) {
          items.push({ kind: p0.packageManager ? 'up' : 'add', text: `packageManager: ${p0.packageManager ? `${pmShort(p0.packageManager)} → ` : ''}${pmShort(p1.packageManager)}` });
          commands.push({ run: 'corepack enable', cwd: '.', why: 'so the pinned package manager version is used' });
        }
        if (items.length) findings.push({ category: 'Runtime', title: `toolchain pins in ${c.path}`, level: commands.length ? 'action' : 'info', items, commands });
      }

      if (base === 'go.mod') {
        const a = parseGoDirective(ctx.show('from', c.oldPath));
        const b = parseGoDirective(ctx.show('to', c.path));
        if (a !== b && b) findings.push({ category: 'Runtime', title: `Go version (${c.path})`, level: 'info', items: [{ kind: a ? 'up' : 'add', text: a ? `${a} → ${b}` : b }], commands: [] });
      }
    }
    return findings;
  },
};
