import { parseRequirements } from '../parsers.js';
import { baseOf, dirOf, joinPath, safeJson, parseVersion } from '../util.js';

/**
 * Framework and tool specific chores that a plain "install" does not cover:
 * browsers for test runners, native rebuilds, prebuilt mobile projects, caches.
 */

const JS_DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const jsDeps = (pkg) => Object.assign({}, ...JS_DEP_FIELDS.map((f) => (pkg && pkg[f]) || {}));

/** A dependency version bump inside package.json that needs a follow-up command. */
const JS_FOLLOWUPS = [
  { dep: /^(@playwright\/test|playwright|playwright-core)$/, title: 'Playwright browsers', run: 'npx playwright install', why: 'each Playwright version needs its own browser builds' },
  { dep: /^cypress$/, title: 'Cypress binary', run: 'npx cypress install', why: 'each Cypress version needs its own binary' },
  { dep: /^electron$/, title: 'Electron native modules', run: 'npx @electron/rebuild', why: 'native modules must be rebuilt for the new Electron version' },
  { dep: /^(prisma|@prisma\/client)$/, title: 'Prisma client', run: 'npx prisma generate', why: 'the generated client must match the Prisma version' },
  { dep: /^(@sveltejs\/kit)$/, title: 'SvelteKit types', run: 'npx svelte-kit sync', major: true },
  { dep: /^(expo)$/, title: 'Expo SDK', run: 'npx expo install --fix', why: 'aligns every Expo package with the new SDK', major: true },
  { dep: /^(react-native)$/, title: 'React Native upgrade', label: 'see https://react-native-community.github.io/upgrade-helper/ for native file changes', major: true },
];

const PY_FOLLOWUPS = [
  { dep: /^playwright$/i, title: 'Playwright browsers (Python)', run: 'playwright install' },
];

function bumped(a, b, major) {
  if (a === b || !b) return false;
  if (!a) return true;
  if (!major) return true;
  const x = parseVersion(a);
  const y = parseVersion(b);
  return !!(x && y && x[0] !== y[0]);
}

export default {
  id: 'frameworks',
  detect(ctx) {
    const findings = [];
    const push = (title, items, commands, level = 'action', summary) => findings.push({ category: 'Frameworks', title, items, commands, level, summary });

    for (const c of ctx.changes) {
      if (/(^|\/)node_modules\//.test(c.path)) continue;
      const base = baseOf(c.path);
      const dir = dirOf(c.path);

      if (base === 'package.json' && c.status !== 'D') {
        const before = jsDeps(safeJson(ctx.show('from', c.oldPath)));
        const after = jsDeps(safeJson(ctx.show('to', c.path)));
        for (const f of JS_FOLLOWUPS) {
          for (const name of Object.keys(after).filter((n) => f.dep.test(n))) {
            if (!bumped(before[name], after[name], f.major)) continue;
            push(f.title, [{ kind: before[name] ? 'up' : 'add', text: before[name] ? `${name} ${before[name]} → ${after[name]}` : `${name} ${after[name]}`, note: f.why }], f.run ? [{ run: f.run, cwd: dir }] : [{ label: f.label, manual: true }]);
            break;
          }
        }
        // React Native: new or changed native dependencies need a pod install.
        const podfile = ['ios/Podfile', 'Podfile'].map((p) => joinPath(dir, p)).find((p) => ctx.existsAt('to', p));
        const lockChanged = ctx.changes.some((x) => /(^|\/)Podfile\.lock$/.test(x.path));
        if (podfile && !lockChanged && ('react-native' in after || 'expo' in after)) {
          const nativeNew = Object.keys(after).filter((n) => before[n] !== after[n] && /(^react-native-|^@react-native|^expo-|^@shopify\/react-native)/.test(n));
          if (nativeNew.length) {
            push('iOS pods for native modules', nativeNew.map((n) => ({ kind: before[n] ? 'up' : 'add', text: `${n} ${after[n]}` })), [{ run: 'pod install', cwd: dirOf(podfile) }]);
          }
        }
      }

      if (/^requirements[\w.-]*\.txt$|^pyproject\.toml$/.test(base) && c.status !== 'D') {
        const before = (base.endsWith('.txt') ? parseRequirements(ctx.show('from', c.oldPath)) : pyprojectDeps(ctx.show('from', c.oldPath))) || {};
        const after = (base.endsWith('.txt') ? parseRequirements(ctx.show('to', c.path)) : pyprojectDeps(ctx.show('to', c.path))) || {};
        for (const f of PY_FOLLOWUPS) {
          const name = Object.keys(after).find((n) => f.dep.test(n));
          if (name && before[name] !== after[name]) push(f.title, [{ kind: before[name] ? 'up' : 'add', text: `${name} ${before[name] ? `${before[name]} → ` : ''}${after[name]}` }], [{ run: f.run, cwd: dir }]);
        }
      }

      // Expo / React Native config plugins regenerate the native projects.
      if (/^app\.(json|config\.(js|ts|mjs|cjs))$/.test(base) && /"expo"\s*:/.test(ctx.show('to', joinPath(dir, 'package.json')) || '')) {
        const hasNative = ctx.existsAt('to', joinPath(dir, 'ios/Podfile')) || ctx.existsAt('to', joinPath(dir, 'android/build.gradle'));
        push('Expo app config', [{ kind: 'change', text: c.path }], [{ run: hasNative ? 'npx expo prebuild' : 'npx expo start --clear', cwd: dir, manual: hasNative, why: hasNative ? 'native projects are generated from app config' : 'clears the bundler cache' }]);
      }

      // Terraform: new modules or providers need `init`, even without a lockfile change.
      if (/\.(tf|tofu)$/.test(base) && c.status !== 'D') {
        const blocks = (t) => new Set([...(t || '').matchAll(/^\s*(module|provider)\s+"([^"]+)"/gm)].map((m) => `${m[1]} ${m[2]}`));
        const a = blocks(ctx.show('from', c.oldPath));
        const added = [...blocks(ctx.show('to', c.path))].filter((x) => !a.has(x));
        const src = (t) => new Set([...(t || '').matchAll(/^\s*source\s*=\s*"([^"]+)"/gm)].map((m) => m[1]));
        const s0 = src(ctx.show('from', c.oldPath));
        const newSources = [...src(ctx.show('to', c.path))].filter((x) => !s0.has(x));
        if (added.length || newSources.length) {
          const tofu = base.endsWith('.tofu');
          push(`${tofu ? 'OpenTofu' : 'Terraform'} modules and providers`, [...added.map((x) => ({ kind: 'add', text: x, note: c.path })), ...(!added.length ? newSources.map((x) => ({ kind: 'change', text: `source ${x}`, note: c.path })) : [])], [{ run: tofu ? 'tofu init' : 'terraform init', cwd: dir }]);
        }
      }

      // Rails encrypted credentials: you will need the right key.
      if (/(^|\/)config\/credentials(\/[\w-]+)?\.yml\.enc$/.test(c.path)) {
        push('Rails credentials', [{ kind: c.status === 'A' ? 'add' : 'change', text: c.path, note: 'needs the matching master key' }], [{ label: 'get the matching key file (config/master.key or config/credentials/<env>.key) from your team', manual: true }], 'warn');
      }

      // Laravel caches config and routes; stale caches hide new settings.
      if (/^(config|routes)\/[^/]+\.php$/.test(c.path) && ctx.existsAt('to', 'artisan') && ctx.options.local !== false && ctx.existsLocal('bootstrap/cache/config.php')) {
        push('Laravel caches', [{ kind: 'change', text: c.path }], [{ run: 'php artisan optimize:clear', cwd: '.' }]);
      }
    }

    // One finding per title.
    const merged = new Map();
    for (const f of findings) {
      if (!merged.has(f.title)) merged.set(f.title, f);
      else {
        const m = merged.get(f.title);
        m.items.push(...f.items);
        for (const cmd of f.commands) if (!m.commands.some((x) => x.run === cmd.run && x.cwd === cmd.cwd)) m.commands.push(cmd);
      }
    }
    return [...merged.values()];
  },
};

/** Dependencies from pyproject.toml ([project] dependencies and Poetry tables), name → spec. */
export function pyprojectDeps(text) {
  if (text == null) return null;
  const out = {};
  const list = text.match(/^dependencies\s*=\s*\[([\s\S]*?)\]\s*$/m);
  if (list) {
    for (const m of list[1].matchAll(/["']([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?\s*([^"']*)["']/g)) out[m[1].toLowerCase()] = m[2].trim() || '*';
  }
  const poetry = text.match(/^\[tool\.poetry\.(?:group\.\w+\.)?dependencies\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m);
  if (poetry) {
    for (const m of poetry[1].matchAll(/^([A-Za-z0-9_.-]+)\s*=\s*(?:"([^"]*)"|\{[^}]*version\s*=\s*"([^"]*)")/gm)) out[m[1].toLowerCase()] = m[2] || m[3] || '*';
  }
  return out;
}
