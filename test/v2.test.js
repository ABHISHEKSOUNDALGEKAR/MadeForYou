import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scratchRepo, json, runCli } from './helpers.js';
import { Repo } from '../src/git.js';
import { analyze } from '../src/analyze.js';
import { detectWorkspaces, affectedWorkspaces } from '../src/workspaces.js';
import { previewIncoming } from '../src/incoming.js';
import { parseJsonc, parseCondaEnv, parseJuliaManifest, parseRenvLock, parseNameVersionList, parseCartfileResolved } from '../src/parsers.js';
import { pyprojectDeps } from '../src/detectors/frameworks.js';

const run = (r, from, to, opts = {}) => analyze(new Repo(r.dir), { from, to, label: 'test' }, opts);
const find = (report, category, titlePart = '') => report.findings.find((f) => f.category === category && f.title.includes(titlePart));
const texts = (finding) => finding.items.map((i) => i.text);
const runs = (report) => report.commands.map((c) => c.run || c.label);

test('new parsers: JSONC, conda, Julia, renv, Helm-style lists, Carthage, pyproject', () => {
  assert.deepEqual(parseJsonc('{\n // a comment\n "url": "http://x//y", /* block */ "list": [1, 2,],\n}'), { url: 'http://x//y', list: [1, 2] });
  assert.deepEqual(parseCondaEnv('name: app\ndependencies:\n  - python=3.11\n  - conda-forge::numpy>=1.26\n  - pip:\n    - requests==2.32.0\n'), { python: '3.11', numpy: '1.26', requests: '2.32.0' });
  assert.deepEqual(parseJuliaManifest('[[deps.JSON]]\nuuid = "x"\nversion = "0.21.4"\n\n[[deps.Dates]]\nuuid = "y"\n'), { JSON: '0.21.4' });
  assert.deepEqual(parseRenvLock(json({ Packages: { dplyr: { Version: '1.1.4' } } })), { dplyr: '1.1.4' });
  assert.deepEqual(parseNameVersionList('dependencies:\n- name: redis\n  repository: x\n  version: 18.1.0\n'), { redis: '18.1.0' });
  assert.deepEqual(parseCartfileResolved('github "Alamofire/Alamofire" "5.9.1"\n'), { Alamofire: '5.9.1' });
  assert.deepEqual(pyprojectDeps('[project]\ndependencies = [\n  "playwright>=1.45",\n  "httpx[http2]",\n]\n'), { playwright: '>=1.45', httpx: '*' });
});

test('more ecosystems: conda, Julia, renv, Helm, Nix, Zig, Stack, Gleam, Ansible', () => {
  const r = scratchRepo();
  r.write('environment.yml', 'name: ds\ndependencies:\n  - python=3.11\n  - pandas=2.1\n');
  r.write('analysis/Project.toml', 'name = "Analysis"\nuuid = "1234"\n');
  r.write('analysis/Manifest.toml', '[[deps.CSV]]\nversion = "0.10.0"\n');
  r.write('r/renv.lock', json({ Packages: { ggplot2: { Version: '3.4.0' } } }));
  r.write('chart/Chart.yaml', 'name: app\n');
  r.write('chart/Chart.lock', 'dependencies:\n- name: postgresql\n  version: 12.0.0\n');
  r.write('build.zig.zon', '.{ .name = "x" }\n');
  r.write('hs/stack.yaml', 'resolver: lts-22.0\n');
  r.write('ansible/requirements.yml', 'collections:\n  - name: community.general\n');
  r.write('requirements.yml', 'not: ansible\n');
  const a = r.commit();
  r.write('environment.yml', 'name: ds\ndependencies:\n  - python=3.12\n  - pandas=2.2\n  - polars=1.0\n');
  r.write('analysis/Manifest.toml', '[[deps.CSV]]\nversion = "0.10.4"\n');
  r.write('r/renv.lock', json({ Packages: { ggplot2: { Version: '3.5.0' } } }));
  r.write('chart/Chart.lock', 'dependencies:\n- name: postgresql\n  version: 13.2.0\n');
  r.write('flake.lock', '{}\n');
  r.write('build.zig.zon', '.{ .name = "x", .version = "1" }\n');
  r.write('hs/stack.yaml', 'resolver: lts-22.10\n');
  r.write('gleam/gleam.toml', 'name = "g"\n');
  r.write('gleam/manifest.toml', 'packages = [\n  { name = "gleam_stdlib", version = "0.40.0", build_tools = ["gleam"] },\n]\n');
  r.write('ansible/requirements.yml', 'collections:\n  - name: community.general\n  - name: ansible.posix\n');
  r.write('requirements.yml', 'not: ansible, still\n');
  const b = r.commit();
  const report = run(r, a, b);
  const conda = find(report, 'Dependencies', 'conda');
  assert.ok(texts(conda).includes('python 3.11 → 3.12'));
  assert.ok(texts(conda).includes('polars 1.0'));
  assert.equal(conda.commands[0].run, 'conda env update --file environment.yml --prune');
  assert.ok(texts(find(report, 'Dependencies', 'Julia')).includes('CSV 0.10.0 → 0.10.4'));
  assert.equal(find(report, 'Dependencies', 'Julia').scope, 'analysis');
  assert.ok(texts(find(report, 'Dependencies', 'renv')).includes('ggplot2 3.4.0 → 3.5.0'));
  const helm = find(report, 'Dependencies', 'Helm');
  assert.ok(texts(helm).some((t) => t.startsWith('postgresql 12.0.0 → 13.2.0')));
  assert.equal(helm.commands[0].run, 'helm dependency build');
  assert.equal(find(report, 'Dependencies', 'Nix').commands[0].run, 'nix develop');
  assert.equal(find(report, 'Dependencies', 'Zig').commands[0].run, 'zig build --fetch');
  assert.equal(find(report, 'Dependencies', 'Stack').commands[0].run, 'stack build --only-dependencies');
  assert.ok(texts(find(report, 'Dependencies', 'Gleam')).some((t) => t.startsWith('gleam_stdlib')));
  const galaxy = report.findings.filter((f) => f.title.startsWith('Ansible Galaxy'));
  assert.equal(galaxy.length, 1, 'only the real Ansible requirements file counts');
  assert.equal(galaxy[0].scope, 'ansible');
});

test('more migration tools, seeds and code generators', () => {
  const r = scratchRepo();
  r.write('Cargo.toml', '[package]\nname = "api"\n');
  r.write('main.go', 'package main\n');
  r.write('pubspec.yaml', 'name: app\ndev_dependencies:\n  build_runner: ^2.4.0\n');
  const a = r.commit();
  r.write('migrations/2024-05-01-120000_create_users/up.sql', 'create table users();\n');
  r.write('db/migrations/20240501120000_add_orders.sql', '-- migrate:up\n');
  r.write('src/Migrations/Version20240501120000.php', '<?php\n');
  r.write('db/seeds.rb', 'User.create!\n');
  r.write('main.go', 'package main\n\n//go:generate stringer -type=Color\n');
  r.write('lib/user.dart', "part 'user.g.dart';\nclass User {}\n");
  r.write('src/content/config.ts', 'export const collections = {};\n');
  const b = r.commit();
  const report = run(r, a, b);
  assert.equal(find(report, 'Database', 'Diesel').commands[0].run, 'diesel migration run');
  assert.deepEqual(texts(find(report, 'Database', 'Diesel')), ['2024-05-01-120000_create_users']);
  assert.equal(find(report, 'Database', 'dbmate').commands[0].run, 'dbmate up');
  assert.ok(find(report, 'Database', 'Doctrine'));
  const seeds = find(report, 'Database', 'seed data');
  assert.equal(seeds.level, 'info');
  assert.equal(seeds.commands[0].run, 'bin/rails db:seed');
  assert.equal(seeds.commands[0].manual, true);
  assert.equal(find(report, 'Code generation', 'go:generate').commands[0].run, 'go generate ./...');
  assert.equal(find(report, 'Code generation', 'build_runner').commands[0].run, 'dart run build_runner build --delete-conflicting-outputs');
  assert.equal(find(report, 'Code generation', 'Astro').commands[0].run, 'npx astro sync');
});

test('framework chores: test browsers, Terraform modules, Rails credentials, iOS pods', () => {
  const r = scratchRepo();
  r.write('package.json', json({ devDependencies: { '@playwright/test': '1.44.0', cypress: '13.0.0' } }));
  r.write('infra/main.tf', 'provider "aws" {}\n');
  r.write('mobile/package.json', json({ dependencies: { 'react-native': '0.74.0' } }));
  r.write('mobile/ios/Podfile', "platform :ios, '13.0'\n");
  const a = r.commit();
  r.write('package.json', json({ devDependencies: { '@playwright/test': '1.47.0', cypress: '13.0.0' } }));
  r.write('infra/main.tf', 'provider "aws" {}\nmodule "vpc" {\n  source = "terraform-aws-modules/vpc/aws"\n}\n');
  r.write('config/credentials.yml.enc', 'secret\n');
  r.write('mobile/package.json', json({ dependencies: { 'react-native': '0.74.0', 'react-native-maps': '1.15.0' } }));
  const b = r.commit();
  const report = run(r, a, b);
  const pw = find(report, 'Frameworks', 'Playwright');
  assert.equal(pw.commands[0].run, 'npx playwright install');
  assert.equal(find(report, 'Frameworks', 'Cypress'), undefined, 'cypress did not change');
  const tf = find(report, 'Frameworks', 'Terraform');
  assert.deepEqual(texts(tf), ['module vpc']);
  assert.deepEqual(tf.commands[0], { run: 'terraform init', cwd: 'infra' });
  assert.equal(find(report, 'Frameworks', 'Rails credentials').level, 'warn');
  const pods = find(report, 'Frameworks', 'iOS pods');
  assert.deepEqual(pods.commands[0], { run: 'pod install', cwd: 'mobile/ios' });
});

test('editor setup: VS Code extensions, debug configs, JetBrains run configs, direnv', () => {
  const r = scratchRepo();
  r.write('.vscode/extensions.json', '{\n  // team picks\n  "recommendations": ["dbaeumer.vscode-eslint"],\n}\n');
  r.write('.vscode/launch.json', json({ configurations: [{ name: 'Server' }] }));
  const a = r.commit();
  r.write('.vscode/extensions.json', '{\n  "recommendations": ["dbaeumer.vscode-eslint", "prisma.prisma"],\n  "unwantedRecommendations": ["hookyqr.beautify"]\n}\n');
  r.write('.vscode/launch.json', json({ configurations: [{ name: 'Server' }, { name: 'Jest: current file' }] }));
  r.write('.run/Dev server.run.xml', '<component name="ProjectRunConfigurationManager">\n  <configuration name="Dev server" type="js.build_tools.npm" />\n</component>\n');
  r.write('.zed/settings.json', '{}\n');
  r.write('.envrc', 'use flake\n');
  const b = r.commit();
  const report = run(r, a, b, { options: { local: false } });
  const ext = find(report, 'Editor', 'extensions');
  assert.equal(ext.level, 'action');
  assert.ok(texts(ext).includes('prisma.prisma'));
  assert.equal(ext.commands[0].run, 'code --install-extension prisma.prisma');
  assert.equal(ext.commands[0].manual, true);
  assert.deepEqual(texts(find(report, 'Editor', 'debug')), ['Jest: current file']);
  assert.deepEqual(texts(find(report, 'Editor', 'JetBrains')), ['Dev server']);
  assert.ok(texts(find(report, 'Editor', 'shared editor settings')).includes('.zed/settings.json'));
  assert.equal(find(report, 'Environment', 'direnv').commands[0].run, 'direnv allow');
});

test('"your code": files you work on that someone else changed', () => {
  const r = scratchRepo();
  r.git('config', 'user.email', 'test@example.com');
  r.write('src/billing.js', 'v1\n');
  r.write('src/other.js', 'x\n');
  const a = r.commit('my work');
  r.write('src/billing.js', 'v2\n');
  r.write('src/other.js', 'y\n');
  r.write('src/new.js', 'z\n');
  r.commit('their work', 'Dana');
  r.write('src/other.js', 'z\n');
  const b = r.commit('more of mine');
  const report = run(r, a, b);
  const yours = find(report, 'Your code');
  assert.ok(yours);
  assert.deepEqual(texts(yours).sort(), ['src/billing.js', 'src/other.js']);
  assert.equal(yours.items.find((i) => i.text === 'src/billing.js').note, 'by Dana');
  assert.equal(find(run(r, a, b, { options: { local: false } }), 'Your code'), undefined, 'not in CI output');
});

test('CODEOWNERS changes are listed', () => {
  const r = scratchRepo();
  r.write('.github/CODEOWNERS', '* @team/core\n');
  const a = r.commit();
  r.write('.github/CODEOWNERS', '* @team/core\n/billing/ @team/payments\n');
  const b = r.commit();
  assert.deepEqual(texts(find(run(r, a, b), 'Repository', 'code owners')), ['/billing/ @team/payments']);
});

function monorepo() {
  const r = scratchRepo();
  r.write('package.json', json({ name: 'root', private: true }));
  r.write('pnpm-workspace.yaml', 'packages:\n  - "packages/*"\n  - apps/*\n');
  r.write('packages/ui/package.json', json({ name: '@acme/ui', version: '1.0.0' }));
  r.write('packages/utils/package.json', json({ name: '@acme/utils', version: '1.0.0' }));
  r.write('apps/web/package.json', json({ name: 'web', dependencies: { '@acme/ui': 'workspace:*' } }));
  r.write('apps/docs/package.json', json({ name: 'docs', dependencies: { '@acme/utils': 'workspace:*' } }));
  r.write('apps/admin/package.json', json({ name: 'admin', dependencies: { web: 'workspace:*' } }));
  r.write('apps/web/src/index.ts', 'export {}\n');
  r.write('packages/ui/src/button.tsx', 'export {}\n');
  return r;
}

test('workspaces: pnpm, Cargo, go.work and uv are detected with their internal dependencies', () => {
  const r = monorepo();
  r.write('Cargo.toml', '[workspace]\nmembers = ["crates/*"]\n');
  r.write('crates/core/Cargo.toml', '[package]\nname = "core"\n');
  r.write('crates/cli/Cargo.toml', '[package]\nname = "cli"\n\n[dependencies]\ncore = { path = "../core" }\n');
  r.write('go.work', 'go 1.22\n\nuse (\n  ./svc/auth\n  ./svc/shared\n)\n');
  r.write('svc/shared/go.mod', 'module example.com/shared\n');
  r.write('svc/auth/go.mod', 'module example.com/auth\n\nrequire example.com/shared v0.0.0\n');
  const head = r.commit();
  const ws = detectWorkspaces(new Repo(r.dir), head);
  const by = Object.fromEntries(ws.map((w) => [w.name, w]));
  assert.deepEqual([...by.web.deps], ['@acme/ui']);
  assert.deepEqual([...by.admin.deps], ['web']);
  assert.deepEqual([...by.cli.deps], ['core']);
  assert.deepEqual([...by['example.com/auth'].deps], ['example.com/shared']);
  assert.equal(by['@acme/ui'].tool, 'pnpm');
});

test('affected: changed workspaces plus everything that depends on them', () => {
  const r = monorepo();
  const head = r.commit();
  const ws = detectWorkspaces(new Repo(r.dir), head);
  const res = affectedWorkspaces(ws, ['packages/ui/src/button.tsx']);
  assert.deepEqual(res.affected.map((a) => [a.name, a.reason]), [['@acme/ui', 'changed'], ['web', 'depends on @acme/ui'], ['admin', 'depends on web']]);
  const shared = affectedWorkspaces(ws, ['pnpm-lock.yaml']);
  assert.equal(shared.affected.length, 5, 'a root lockfile affects everything');
  assert.deepEqual(affectedWorkspaces(ws, ['README.md']).unowned, ['README.md']);
});

test('catchup affected on the command line, against the default branch and uncommitted edits', () => {
  const r = monorepo();
  r.commit();
  r.git('checkout', '-q', '-b', 'feature');
  r.write('packages/utils/index.js', 'export const x = 1;\n');
  r.commit('utils');
  r.write('apps/web/src/index.ts', 'export const y = 2;\n'); // uncommitted
  const names = runCli(['affected', '--names'], r.dir);
  assert.equal(names.status, 0, names.stderr);
  assert.deepEqual(names.stdout.trim().split('\n'), ['@acme/utils', 'web', 'docs', 'admin']);
  const paths = runCli(['affected', '--paths'], r.dir);
  assert.ok(paths.stdout.includes('apps/docs'));
  const data = JSON.parse(runCli(['affected', '--json'], r.dir).stdout);
  assert.equal(data.workspaces.length, 5);
  assert.equal(data.affected.find((a) => a.name === 'docs').reason, 'depends on @acme/utils');
  const human = runCli(['affected'], r.dir);
  assert.match(human.stdout, /4 workspaces of 5 affected/);
  assert.match(runCli(['affected', '--markdown'], r.dir).stdout, /\| `docs` \| `apps\/docs` \| depends on @acme\/utils \|/);
});

test('--scope focuses a briefing on one workspace and keeps shared files', () => {
  const r = monorepo();
  const a = r.commit();
  r.write('apps/web/package.json', json({ name: 'web', dependencies: { '@acme/ui': 'workspace:*', react: '19.0.0' } }));
  r.write('apps/docs/package.json', json({ name: 'docs', dependencies: { '@acme/utils': 'workspace:*', vitepress: '1.0.0' } }));
  r.write('.nvmrc', '22\n');
  const b = r.commit();
  const all = run(r, a, b);
  assert.deepEqual(all.stats.workspaces.sort(), ['docs', 'web']);
  const focused = run(r, a, b, { options: { scope: ['web'] } });
  assert.deepEqual(focused.stats.scope, ['apps/web']);
  assert.equal(focused.stats.hiddenByScope, 1);
  const items = focused.findings.flatMap((f) => f.items.map((i) => i.text)).join('\n');
  assert.match(items, /react/);
  assert.doesNotMatch(items, /vitepress/);
  assert.ok(find(focused, 'Runtime'), 'root files still count');
  const cli = runCli([`${a}..${b}`, '--scope', 'apps/docs'], r.dir);
  assert.match(cli.stdout, /focused on apps\/docs/);
  assert.match(cli.stdout, /vitepress/);
});

function cloneWithRemote() {
  const origin = scratchRepo();
  origin.write('package.json', json({ dependencies: { express: '4.0.0' } }));
  origin.write('src/app.js', 'v1\n');
  origin.write('README.md', 'hi\n');
  origin.commit('start');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-clone-'));
  const git = (...args) => {
    const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: origin.env });
    if (res.status !== 0) throw new Error(res.stderr);
    return res.stdout.trim();
  };
  spawnSync('git', ['clone', '-q', origin.dir, dir], { encoding: 'utf8', env: origin.env });
  return { origin, dir, git };
}

test('incoming: preview what a pull will bring, and which of your edits it collides with', () => {
  const { origin, dir, git } = cloneWithRemote();
  origin.write('package.json', json({ dependencies: { express: '5.0.0' } }));
  origin.write('src/app.js', 'v2 upstream\n');
  origin.commit('upgrade express', 'Sam');
  // Local: an uncommitted edit to the same file, and an unrelated local commit.
  fs.writeFileSync(path.join(dir, 'README.md'), 'local\n');
  git('commit', '-qam', 'readme');
  fs.writeFileSync(path.join(dir, 'src/app.js'), 'my local edit\n');

  const report = previewIncoming(new Repo(dir), {});
  assert.equal(report.incoming.behind, 1);
  assert.equal(report.incoming.ahead, 1);
  assert.equal(report.incoming.fetched, true);
  assert.ok(texts(find(report, 'Dependencies', 'npm')).includes('express 4.0.0 → 5.0.0'));
  const clash = find(report, 'Heads-up', 'also changed upstream');
  assert.deepEqual(clash.items.map((i) => [i.text, i.note]), [['src/app.js', 'uncommitted']]);
  // Nothing on disk moved.
  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8').includes('4.0.0'), true);

  const cli = runCli(['incoming', '--exit-code'], dir);
  assert.equal(cli.status, 3);
  assert.match(cli.stdout, /1 incoming commit from origin\/main, and you are 1 ahead/);
  assert.match(cli.stdout, /git pull && catchup --fix/);

  git('stash', '-q');
  git('pull', '-q', '--no-rebase', '--no-edit');
  const after = runCli(['incoming'], dir);
  assert.equal(after.status, 0);
  assert.match(after.stdout, /Up to date with origin\/main/);
});

test('incoming without an upstream explains what to do', () => {
  const r = scratchRepo();
  r.write('a', '1');
  r.commit();
  const res = runCli(['incoming'], r.dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /no upstream/);
});

test('init writes a config, hooks and a workflow, and never overwrites without --force', () => {
  const r = monorepo();
  r.write('db/migrate/20240101000000_create_users.rb', 'class CreateUsers; end\n');
  r.commit();
  const res = runCli(['init', '--hooks', '--ci'], r.dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /found\s+Node\.js/);
  assert.match(res.stdout, /migrations\s+Rails/);
  assert.match(res.stdout, /workspaces\s+5 \(pnpm\)/);
  const config = JSON.parse(r.read('.catchuprc.json'));
  assert.deepEqual(config.scope, []);
  assert.match(r.read('.github/workflows/catchup.yml'), /uses: ABHISHEKSOUNDALGEKAR\/MadeForYou@v2/);
  assert.match(fs.readFileSync(path.join(r.dir, '.git/hooks/post-merge'), 'utf8'), /catchup/);
  fs.writeFileSync(path.join(r.dir, '.catchuprc.json'), '{"rules":[1]}');
  const again = runCli(['init'], r.dir);
  assert.match(again.stdout, /kept your existing \.catchuprc\.json/);
  assert.equal(r.read('.catchuprc.json'), '{"rules":[1]}');
});

test('completion scripts for bash, zsh and fish', () => {
  const r = scratchRepo();
  assert.match(runCli(['completion', 'bash'], r.dir).stdout, /complete -F _catchup catchup/);
  assert.match(runCli(['completion', 'zsh'], r.dir).stdout, /compdef _catchup/);
  assert.match(runCli(['completion', 'fish'], r.dir).stdout, /complete -c catchup -n '__fish_use_subcommand' -a incoming/);
  assert.equal(runCli(['completion', 'tcsh'], r.dir).status, 2);
});

test('plugins: project detectors loaded from the config', () => {
  const r = scratchRepo();
  r.write('stories/Button.stories.tsx', 'export default {}\n');
  r.write('tools/storybook.js', `export default {
  id: 'storybook',
  detect(ctx) {
    const hits = ctx.changes.filter((c) => c.path.endsWith('.stories.tsx'));
    return hits.length ? [{ category: 'Project rules', title: 'stories changed', level: 'action', items: hits.map((c) => ({ kind: 'change', text: c.path })), commands: [{ run: 'npm run storybook:build', cwd: '.' }] }] : [];
  },
};
`);
  r.write('tools/broken.js', 'export default { nope: true };\n');
  r.write('.catchuprc.json', json({ plugins: ['./tools/storybook.js', './tools/broken.js'] }));
  const a = r.commit();
  r.write('stories/Button.stories.tsx', 'export default { title: "Button" }\n');
  const b = r.commit();
  const res = runCli([`${a}..${b}`, '--json'], r.dir);
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.ok(data.findings.some((f) => f.title === 'stories changed'));
  assert.ok(data.errors.some((e) => e.detector === './tools/broken.js'));
});

test('help lists every command', () => {
  const r = scratchRepo();
  const out = runCli(['--help'], r.dir).stdout;
  for (const cmd of ['incoming', 'doctor', 'setup', 'digest', 'affected', 'init', 'hook', 'completion', 'demo']) assert.match(out, new RegExp(`catchup ${cmd}`));
});

/** A fake machine: which tools exist and what they print. */
function machine(tools = {}) {
  return (bin, args) => {
    const key = `${bin} ${args.join(' ')}`;
    const hit = key in tools ? tools[key] : tools[bin];
    if (hit === undefined || hit === null) return { ok: false, found: false, out: '', version: null };
    const out = String(hit);
    return { ok: true, found: true, out, version: (out.match(/(\d+\.\d+(?:\.\d+)?)/) || [])[1] || null };
  };
}

test('doctor: new toolchains, VS Code extensions, direnv and Playwright browsers', async () => {
  const { runDoctor } = await import('../src/doctor.js');
  const r = scratchRepo();
  r.write('build.zig', 'const std = @import("std");\n');
  r.write('Chart.yaml', 'name: app\n');
  r.write('.vscode/extensions.json', '{ "recommendations": ["esbenp.prettier-vscode", "prisma.prisma"] }\n');
  r.write('.envrc', 'dotenv\n');
  r.write('package.json', json({ devDependencies: { '@playwright/test': '1.47.0' } }));
  r.write('node_modules/@playwright/test/package.json', json({ version: '1.47.0' }));
  r.write('.gitignore', 'node_modules/\n');
  r.commit();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-home-'));
  const report = await runDoctor(new Repo(r.dir), {
    options: {
      probe: machine({ helm: 'v3.15.0', code: '1.95.0', 'code --list-extensions': 'esbenp.prettier-vscode\n', direnv: '2.34.0', 'direnv status': 'Found RC path /x/.envrc\nFound RC allowed 1\n', node: 'v22.1.0', npm: '10.0.0' }),
      portInUse: async () => false,
      env: { HOME: home, PATH: '' },
    },
  });
  const byTitle = (t) => report.checks.find((c) => c.title.includes(t));
  assert.equal(byTitle('Zig is not installed').status, 'fail');
  assert.equal(byTitle('Helm').status, 'ok');
  const ext = byTitle('recommended VS Code extensions');
  assert.equal(ext.status, 'warn');
  assert.equal(ext.commands[0].run, 'code --install-extension prisma.prisma');
  assert.equal(byTitle('direnv (.envrc)').status, 'warn');
  const pw = byTitle('Playwright browsers');
  assert.equal(pw.status, 'warn');
  assert.equal(pw.commands[0].run, 'npx playwright install');
  fs.mkdirSync(path.join(home, process.platform === 'darwin' ? 'Library/Caches/ms-playwright/chromium-1140' : '.cache/ms-playwright/chromium-1140'), { recursive: true });
  const again = await runDoctor(new Repo(r.dir), { options: { probe: machine({ node: 'v22.1.0' }), portInUse: async () => false, env: { HOME: home, PATH: '' } } });
  assert.equal(again.checks.find((c) => c.title === 'Playwright browsers').status, 'ok');
});
