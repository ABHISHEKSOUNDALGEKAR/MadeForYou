import fs from 'node:fs';
import path from 'node:path';
import { baseOf } from './util.js';
import { MIGRATION_FRAMEWORKS } from './detectors/database.js';
import { detectWorkspaces } from './workspaces.js';
import { installHooks } from './hooks.js';

const STACKS = [
  [/^package\.json$/, 'Node.js'],
  [/^(pyproject\.toml|requirements[\w.-]*\.txt|Pipfile|setup\.py|environment\.ya?ml)$/, 'Python'],
  [/^Cargo\.toml$/, 'Rust'],
  [/^go\.mod$/, 'Go'],
  [/^Gemfile$/, 'Ruby'],
  [/^composer\.json$/, 'PHP'],
  [/^pubspec\.yaml$/, 'Dart / Flutter'],
  [/^mix\.exs$/, 'Elixir'],
  [/\.(csproj|fsproj|sln)$/, '.NET'],
  [/^(pom\.xml|build\.gradle(\.kts)?|build\.sbt)$/, 'JVM'],
  [/^(Package\.swift|Podfile)$/, 'Swift / iOS'],
  [/^(deno\.jsonc?)$/, 'Deno'],
  [/^(stack\.yaml|[\w-]+\.cabal)$/, 'Haskell'],
  [/^(Project\.toml)$/, 'Julia'],
  [/^(renv\.lock|DESCRIPTION)$/, 'R'],
  [/^build\.zig(\.zon)?$/, 'Zig'],
  [/^(CMakeLists\.txt|conanfile\.(txt|py)|vcpkg\.json)$/, 'C / C++'],
  [/^(docker-)?compose(\.[\w-]+)?\.ya?ml$|^Dockerfile$/, 'Docker'],
  [/\.tf$/, 'Terraform'],
  [/^Chart\.yaml$/, 'Helm'],
  [/^(flake\.nix|shell\.nix|devbox\.json)$/, 'Nix'],
];

const WORKFLOW = `name: catchup
on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  catchup:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ABHISHEKSOUNDALGEKAR/MadeForYou@v2
`;

/** What kind of project is this? Languages, migration tools and workspaces, from the files at HEAD. */
export function describeProject(repo) {
  const head = repo.resolve('HEAD');
  const files = head ? [...repo.tree(head)] : [];
  const stacks = new Set();
  const migrations = new Set();
  for (const f of files) {
    if (/(^|\/)(node_modules|vendor|\.venv|target)\//.test(f)) continue;
    const base = baseOf(f);
    for (const [re, name] of STACKS) if (re.test(base)) stacks.add(name);
    const fw = MIGRATION_FRAMEWORKS.find((m) => m.re.test(f) && m.run && !m.when);
    if (fw) migrations.add(fw.name);
  }
  const workspaces = head ? detectWorkspaces(repo, head) : [];
  return { stacks: [...stacks], migrations: [...migrations], workspaces };
}

/** Set catchup up in a repository: a config file, optional git hooks and an optional pull request workflow. */
export function initProject(repo, { force = false, hooks = false, ci = false } = {}) {
  const root = repo.root;
  const info = describeProject(repo);
  const written = [];
  const skipped = [];

  const configPath = path.join(root, '.catchuprc.json');
  if (fs.existsSync(configPath) && !force) skipped.push('.catchuprc.json');
  else {
    const config = {
      $comment: 'catchup settings: https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou#team-rules',
      ignore: [],
      rules: [],
      doctor: [],
    };
    if (info.workspaces.length) {
      config.scope = [];
      config.affected = { global: [], ignore: ['**/*.md'] };
    }
    config.plugins = [];
    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
    written.push('.catchuprc.json');
  }

  if (hooks) {
    installHooks(repo);
    written.push('git hooks (post-merge, post-checkout, post-rewrite)');
  }

  if (ci) {
    const wf = path.join(root, '.github', 'workflows', 'catchup.yml');
    if (fs.existsSync(wf) && !force) skipped.push('.github/workflows/catchup.yml');
    else {
      fs.mkdirSync(path.dirname(wf), { recursive: true });
      fs.writeFileSync(wf, WORKFLOW);
      written.push('.github/workflows/catchup.yml');
    }
  }
  return { info, written, skipped };
}
