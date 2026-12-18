import { parseMakeTargets, parseJustRecipes } from '../parsers.js';
import { baseOf } from '../util.js';

const CONFIG_RE = [
  /^tsconfig[\w.-]*\.json$/,
  /^jsconfig\.json$/,
  /^(\.eslintrc(\.\w+)?|eslint\.config\.\w+)$/,
  /^(\.prettierrc(\.\w+)?|prettier\.config\.\w+)$/,
  /^biome\.jsonc?$/,
  /^\.editorconfig$/,
  /^(ruff|\.ruff)\.toml$/,
  /^\.rubocop\.ya?ml$/,
  /^\.golangci\.ya?ml$/,
  /^(rustfmt|\.rustfmt|clippy)\.toml$/,
  /^\.stylelintrc(\.\w+)?$/,
];
const BUILD_RE = /^(vite|vitest|next|nuxt|svelte|astro|remix|webpack|rollup|esbuild|tsup|babel|postcss|tailwind|jest|playwright|turbo|nx)\.config\.\w+$|^(turbo|nx|lerna|angular)\.json$|^\.babelrc$/;
const CI_RE = /^(\.github\/workflows\/|\.gitlab-ci\.yml$|\.circleci\/|azure-pipelines\.yml$|bitbucket-pipelines\.yml$|\.buildkite\/|Jenkinsfile$)/;

function diffSets(a, b) {
  const items = [];
  for (const x of b) if (!a.has(x)) items.push({ kind: 'add', text: x });
  for (const x of a) if (!b.has(x)) items.push({ kind: 'remove', text: x });
  return items;
}

export default {
  id: 'tooling',
  detect(ctx) {
    const findings = [];
    const taskItems = [];
    for (const c of ctx.changes) {
      const base = baseOf(c.path);
      if (base === 'Makefile' || base === 'makefile' || base === 'GNUmakefile') {
        const items = diffSets(parseMakeTargets(ctx.show('from', c.oldPath)) || new Set(), parseMakeTargets(ctx.show('to', c.path)) || new Set());
        for (const it of items) taskItems.push({ ...it, text: `make ${it.text}`, note: c.path === base ? undefined : c.path });
      }
      if (/^\.?justfile$/i.test(base)) {
        const items = diffSets(parseJustRecipes(ctx.show('from', c.oldPath)) || new Set(), parseJustRecipes(ctx.show('to', c.path)) || new Set());
        for (const it of items) taskItems.push({ ...it, text: `just ${it.text}` });
      }
    }
    if (taskItems.length) findings.push({ category: 'Scripts & tasks', title: 'task runner targets', level: 'info', items: taskItems, commands: [] });

    const config = ctx.changes.filter((c) => CONFIG_RE.some((re) => re.test(baseOf(c.path))) && !c.path.includes('node_modules/'));
    const build = ctx.changes.filter((c) => BUILD_RE.test(baseOf(c.path)) && !c.path.includes('node_modules/'));
    if (config.length || build.length) {
      findings.push({
        category: 'Tooling',
        title: 'editor, lint and build config',
        level: 'info',
        items: [...build, ...config].map((c) => ({ kind: c.status === 'A' ? 'add' : c.status === 'D' ? 'remove' : 'change', text: c.path })),
        commands: [{ label: build.length ? 'restart your dev server and your editor\'s language server' : 'restart your editor\'s language server', manual: true }],
      });
    }

    const ci = ctx.changes.filter((c) => CI_RE.test(c.path));
    if (ci.length) {
      findings.push({ category: 'Tooling', title: 'CI pipelines', level: 'info', items: ci.map((c) => ({ kind: c.status === 'A' ? 'add' : c.status === 'D' ? 'remove' : 'change', text: c.path })), commands: [] });
    }
    return findings;
  },
};
