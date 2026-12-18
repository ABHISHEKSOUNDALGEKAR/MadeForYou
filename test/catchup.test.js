import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scratchRepo, json, runCli } from './helpers.js';
import { Repo } from '../src/git.js';
import { analyze } from '../src/analyze.js';
import { resolveRange } from '../src/range.js';
import { buildDemoRepo } from '../src/demo.js';
import { renderMarkdown, renderTerminal } from '../src/render.js';
import { installHooks, uninstallHooks } from '../src/hooks.js';

const run = (r, from, to, opts = {}) => analyze(new Repo(r.dir), { from, to, label: 'test' }, opts);
const find = (report, category, titlePart = '') => report.findings.find((f) => f.category === category && f.title.includes(titlePart));
const texts = (finding) => finding.items.map((i) => i.text);

test('the demo produces a briefing across every major category', () => {
  const { dir, start } = buildDemoRepo();
  const repo = new Repo(dir);
  const report = analyze(repo, { from: start, to: repo.resolve('HEAD'), label: 'demo' });
  const cats = new Set(report.findings.map((f) => f.category));
  for (const c of ['Runtime', 'Dependencies', 'Environment', 'Database', 'Code generation', 'Containers', 'Heads-up', 'Scripts & tasks']) assert.ok(cats.has(c), `missing ${c}`);
  assert.equal(report.stats.commits, 6);
  assert.deepEqual(report.stats.authors.sort(), ['Aisha', 'Marco', 'Priya']);
  const npm = find(report, 'Dependencies', 'npm');
  assert.ok(texts(npm).includes('react 18.3.1 → 19.0.0'));
  assert.ok(texts(npm).includes('moment'));
  assert.equal(npm.commands[0].run, 'npm install');
  const code = find(report, 'Environment', 'read by code');
  assert.deepEqual(texts(code), ['STRIPE_WEBHOOK_SECRET']);
});

test('npm workspaces install from the folder that owns the lockfile', () => {
  const r = scratchRepo();
  r.write('package.json', json({ name: 'root', workspaces: ['packages/*'] }));
  r.write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  r.write('packages/web/package.json', json({ name: 'web', dependencies: { vue: '3.4.0' } }));
  const a = r.commit();
  r.write('packages/web/package.json', json({ name: 'web', dependencies: { vue: '3.5.0' }, devDependencies: { vitest: '2.0.0' } }));
  r.write('pnpm-lock.yaml', 'lockfileVersion: 9\n# changed\n');
  const b = r.commit();
  const report = run(r, a, b);
  const deps = find(report, 'Dependencies', 'pnpm');
  assert.equal(deps.scope, '.');
  assert.deepEqual(deps.commands, [{ run: 'pnpm install', cwd: '.', why: undefined }]);
  assert.ok(texts(deps).includes('packages/web: vitest 2.0.0 (dev)'));
  assert.ok(texts(deps).includes('packages/web: vue 3.4.0 → 3.5.0'));
});

test('lockfile ecosystems: Cargo, Bundler, Go, pip and Poetry', () => {
  const r = scratchRepo();
  r.write('Cargo.toml', '[package]\nname="x"\n');
  r.write('Cargo.lock', '[[package]]\nname = "serde"\nversion = "1.0.0"\n');
  r.write('api/Gemfile.lock', 'GEM\n  specs:\n    rails (7.0.0)\n');
  r.write('go.mod', 'module x\n\ngo 1.21\n\nrequire github.com/a/b v1.0.0\n');
  r.write('ml/requirements.txt', 'numpy==1.26.0\n');
  r.write('svc/pyproject.toml', '[tool.poetry]\n');
  r.write('svc/poetry.lock', '[[package]]\nname = "fastapi"\nversion = "0.110.0"\n');
  const a = r.commit();
  r.write('Cargo.lock', '[[package]]\nname = "serde"\nversion = "1.0.1"\n\n[[package]]\nname = "tokio"\nversion = "1.0.0"\n');
  r.write('api/Gemfile.lock', 'GEM\n  specs:\n    rails (8.0.0)\n');
  r.write('go.mod', 'module x\n\ngo 1.23\n\nrequire github.com/a/b v1.1.0\n');
  r.write('ml/requirements.txt', 'numpy==2.0.0\npandas==2.2.0\n');
  r.write('svc/poetry.lock', '[[package]]\nname = "fastapi"\nversion = "0.111.0"\n');
  const b = r.commit();
  const report = run(r, a, b);
  const cargo = find(report, 'Dependencies', 'Cargo');
  assert.deepEqual(texts(cargo).sort(), ['serde 1.0.0 → 1.0.1', 'tokio 1.0.0']);
  const bundler = find(report, 'Dependencies', 'Bundler');
  assert.equal(bundler.scope, 'api');
  assert.equal(bundler.items[0].note, 'major');
  assert.ok(find(report, 'Dependencies', 'Go modules'));
  assert.deepEqual(find(report, 'Runtime', 'Go').items[0].text, 'go 1.21 → go 1.23');
  const pip = find(report, 'Dependencies', 'requirements.txt');
  assert.equal(pip.commands[0].run, 'pip install -r requirements.txt');
  assert.equal(pip.commands[0].cwd, 'ml');
  const poetry = find(report, 'Dependencies', 'Poetry');
  assert.equal(poetry.commands[0].run, 'poetry install');
  assert.ok(!report.findings.some((f) => f.title === 'pip packages' && f.scope === 'svc'), 'pyproject owned by poetry should not also trigger pip');
});

test('env templates: new keys, missing locally, and the append action', () => {
  const r = scratchRepo();
  r.write('.env.example', 'A=1\nOLD=x\n');
  r.write('.gitignore', '.env\n');
  const a = r.commit();
  r.write('.env', 'A=1\n');
  r.write('.env.example', 'A=2\nAPI_TOKEN=abc\nNEW_URL=http://x\n');
  const b = r.commit();
  const report = run(r, a, b);
  const env = find(report, 'Environment', '.env.example');
  assert.equal(env.level, 'action');
  const added = env.items.filter((i) => i.kind === 'add');
  assert.deepEqual(added.map((i) => i.text), ['API_TOKEN', 'NEW_URL (example: http://x)']);
  assert.ok(added.every((i) => i.warn));
  assert.ok(env.items.some((i) => i.kind === 'remove' && i.text === 'OLD'));
  env.commands[0].action();
  const local = r.read('.env');
  assert.match(local, /^A=1\n/);
  assert.match(local, /API_TOKEN=abc\nNEW_URL=http:\/\/x\n$/);
});

test('code scan finds new env vars in many languages, skipping documented ones', () => {
  const r = scratchRepo();
  r.write('.env.example', 'KNOWN=1\n');
  r.write('app.py', '');
  const a = r.commit();
  r.write('app.py', 'import os\nx = os.environ["PY_VAR"]\ny = os.getenv("KNOWN")\n');
  r.write('main.go', 'v := os.Getenv("GO_VAR")\n');
  r.write('src/lib.rs', 'let v = std::env::var("RUST_VAR");\n');
  r.write('web/index.ts', 'const v = import.meta.env.VITE_VAR; const n = process.env.NODE_ENV;\n');
  const b = r.commit();
  const names = texts(find(run(r, a, b), 'Environment', 'read by code')).sort();
  assert.deepEqual(names, ['GO_VAR', 'PY_VAR', 'RUST_VAR', 'VITE_VAR']);
});

test('migrations: new ones need running, edited ones get a warning', () => {
  const r = scratchRepo();
  r.write('manage.py', '');
  r.write('shop/migrations/0001_initial.py', '');
  const a = r.commit();
  r.write('shop/migrations/0001_initial.py', '# edited');
  r.write('shop/migrations/0002_order.py', '');
  const b = r.commit();
  const report = run(r, a, b);
  const fresh = find(report, 'Database', 'Django');
  assert.deepEqual(texts(fresh), ['shop/0002_order']);
  assert.equal(fresh.commands[0].run, 'python manage.py migrate');
  assert.ok(find(report, 'Database', 'edited'));
});

test('runtime pins, submodules, compose, breaking commits and custom rules', () => {
  const r = scratchRepo();
  r.write('.tool-versions', 'nodejs 20.0.0\n');
  r.write('compose.yaml', 'services:\n  api:\n    build: .\n');
  r.write('.catchuprc.json', json({ rules: [{ name: 'Regenerate icons', files: ['icons/**'], run: 'npm run icons' }] }));
  const a = r.commit();
  r.write('.tool-versions', 'nodejs 22.0.0\npython 3.12.0\n');
  r.write('compose.yaml', 'services:\n  api:\n    build: .\n  cache:\n    image: redis:7\n');
  r.write('icons/star.svg', '<svg/>');
  r.commit('feat!: new auth flow', 'Lee');
  r.git('commit', '--allow-empty', '-q', '-m', 'fix: patch CVE-2024-12345 in parser');
  const b = r.git('rev-parse', 'HEAD');
  const report = run(r, a, b, { config: JSON.parse(r.read('.catchuprc.json')) });
  assert.deepEqual(texts(find(report, 'Runtime', 'tool versions')).sort(), ['nodejs 20.0.0 → 22.0.0', 'python 3.12.0']);
  assert.deepEqual(texts(find(report, 'Containers')), ['service cache']);
  assert.equal(find(report, 'Containers').commands[0].run, 'docker compose up -d --build');
  const heads = find(report, 'Heads-up');
  assert.deepEqual(heads.items.map((i) => i.tag), ['security', 'breaking']);
  assert.equal(find(report, 'Project rules', 'icons').commands[0].run, 'npm run icons');
});

test('nothing to do is reported cleanly', () => {
  const r = scratchRepo();
  r.write('README.md', 'a');
  const a = r.commit();
  r.write('README.md', 'b');
  const b = r.commit();
  const report = run(r, a, b);
  assert.equal(report.findings.length, 0);
  assert.match(renderTerminal(report), /all caught up/);
  assert.match(renderMarkdown(report), /Nothing in this change needs action/);
});

test('ranges: explicit, three-dot, since, and remembered position', () => {
  const r = scratchRepo();
  r.write('a', '1');
  const c1 = r.commit();
  r.git('checkout', '-q', '-b', 'feature');
  r.write('b', '1');
  const c2 = r.commit();
  r.git('checkout', '-q', 'main');
  r.write('c', '1');
  const c3 = r.commit();
  const repo = new Repo(r.dir);
  assert.deepEqual(resolveRange(repo, { range: 'main...feature' }).from, c1);
  assert.deepEqual(resolveRange(repo, { range: `${c1}..${c3}` }), { from: c1, to: c3, label: `${c1}..${c3}` });
  assert.equal(resolveRange(repo, { range: c1 }).to, c3);
  assert.equal(resolveRange(repo, { since: '1970-01-02' }).from, '4b825dc642cb6eb9a060e54bf8d69288fbee4904');

  // The first plain run falls back to HEAD@{1}; afterwards it remembers.
  const first = runCli(['--json'], r.dir);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).to, c3);
  r.write('d', '1');
  const c4 = r.commit();
  r.write('e', '1');
  const c5 = r.commit();
  const second = JSON.parse(runCli(['--json'], r.dir).stdout);
  assert.equal(second.from, c3);
  assert.equal(second.to, c5);
  assert.ok(c4);
  assert.ok(c2);
});

test('CLI: markdown, exit code, help and errors', () => {
  const { dir, start } = buildDemoRepo();
  const md = runCli([`${start}..HEAD`, '--markdown'], dir);
  assert.equal(md.status, 0, md.stderr);
  assert.match(md.stdout, /After pulling this, run:/);
  assert.match(md.stdout, /npx prisma migrate dev/);
  assert.equal(runCli([`${start}..HEAD`, '--exit-code', '--quiet'], dir).status, 3);
  assert.match(runCli(['--help'], dir).stdout, /Usage/);
  const bad = runCli(['nope-not-a-rev'], dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown revision/);
  const outside = runCli([], fs.mkdtempSync(path.join(path.dirname(dir), 'not-a-repo-')));
  assert.equal(outside.status, 2);
});

test('--fix --yes runs the steps', () => {
  const r = scratchRepo();
  r.write('.catchuprc.json', json({ rules: [{ name: 'touch marker', files: ['trigger.txt'], run: 'node -e "require(\'fs\').writeFileSync(\'marker\', \'ok\')"' }] }));
  const a = r.commit();
  r.write('trigger.txt', 'x');
  const b = r.commit();
  const res = runCli([`${a}..${b}`, '--fix', '--yes'], r.dir);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(r.read('marker'), 'ok');
});

test('git hooks install next to existing hooks and uninstall cleanly', () => {
  const r = scratchRepo();
  r.write('x', '1');
  r.commit();
  const repo = new Repo(r.dir);
  const hookFile = path.join(r.dir, '.git', 'hooks', 'post-merge');
  fs.mkdirSync(path.dirname(hookFile), { recursive: true });
  fs.writeFileSync(hookFile, '#!/bin/sh\necho existing\n');
  installHooks(repo);
  installHooks(repo); // idempotent
  const text = fs.readFileSync(hookFile, 'utf8');
  assert.equal(text.match(/>>> catchup >>>/g).length, 1);
  assert.match(text, /echo existing/);
  uninstallHooks(repo);
  assert.equal(fs.readFileSync(hookFile, 'utf8').trim(), '#!/bin/sh\necho existing');
  assert.ok(!fs.existsSync(path.join(r.dir, '.git', 'hooks', 'post-checkout')));
});

test('the post-merge hook briefs after a real pull', () => {
  const upstream = scratchRepo();
  upstream.write('package.json', json({ dependencies: { a: '1.0.0' } }));
  upstream.commit();
  const clone = scratchRepo();
  fs.rmSync(clone.dir, { recursive: true });
  upstream.git('clone', '-q', upstream.dir, clone.dir);
  installHooks(new Repo(clone.dir));
  upstream.write('package.json', json({ dependencies: { a: '2.0.0' } }));
  upstream.commit();
  const pull = clone.git('pull', '-q', '--no-rebase', 'origin', 'main');
  assert.equal(typeof pull, 'string');
  // The hook's output is printed by git; rerun the same range to check the content.
  const res = runCli(['--hook=post-merge'], clone.dir);
  assert.match(res.stdout, /a 1\.0\.0 → 2\.0\.0/);
});

test('markdown reports leave out anything about the local machine', () => {
  const { dir, start } = buildDemoRepo();
  const md = runCli([`${start}..HEAD`, '--markdown'], dir).stdout;
  assert.doesNotMatch(md, /missing from your|not set on this machine|append \d+ missing/);
  assert.match(md, /STRIPE_WEBHOOK_SECRET/);
});
