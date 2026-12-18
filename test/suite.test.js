import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { scratchRepo, json, runCli } from './helpers.js';
import { Repo } from '../src/git.js';
import { runDoctor } from '../src/doctor.js';
import { buildDigest } from '../src/digest.js';
import { buildDemoRepo } from '../src/demo.js';
import { satisfies } from '../src/semver.js';
import { normalizeSince, resolveRange } from '../src/range.js';
import { renderDoctor, renderDigest, renderDigestMarkdown } from '../src/render.js';
import { analyze } from '../src/analyze.js';

/** A fake machine: which tools exist and what they print. */
function machine(tools = {}) {
  return (bin, args) => {
    const key = `${bin} ${args.join(' ')}`;
    const hit = key in tools ? tools[key] : tools[bin];
    if (hit === undefined || hit === null) return { ok: false, found: false, out: '', version: null };
    if (hit === false) return { ok: false, found: true, out: '', version: null };
    const out = String(hit);
    return { ok: true, found: true, out, version: (out.match(/(\d+\.\d+(?:\.\d+)?)/) || [])[1] || null };
  };
}
const noPorts = async () => false;
const doctor = (r, tools, extra = {}) => runDoctor(new Repo(r.dir), { config: extra.config || {}, options: { probe: machine(tools), portInUse: extra.portInUse || noPorts, env: extra.env || {} } });
const check = (report, title) => report.checks.find((c) => c.title.includes(title));

test('semver ranges used by engines, pins and requires-python', () => {
  assert.equal(satisfies('20.11.1', '>=18'), true);
  assert.equal(satisfies('16.20.0', '>=18'), false);
  assert.equal(satisfies('20.11.1', '^20.1'), true);
  assert.equal(satisfies('21.0.0', '^20.1'), false);
  assert.equal(satisfies('0.3.1', '^0.2.0'), false);
  assert.equal(satisfies('3.11.4', '~3.11'), true);
  assert.equal(satisfies('3.12.0', '~3.11'), false);
  assert.equal(satisfies('18.19.0', '18.x'), true);
  assert.equal(satisfies('22.1.0', '18 || 20 || >=22'), true);
  assert.equal(satisfies('21.1.0', '18 || 20 || >=22'), false);
  assert.equal(satisfies('3.10.2', '>=3.9,<3.13'), true);
  assert.equal(satisfies('3.13.0', '>=3.9,<3.13'), false);
  assert.equal(satisfies('3.12.1', '~=3.10'), true);
  assert.equal(satisfies('4.0.0', '~=3.10'), false);
  assert.equal(satisfies('20.0.0', 'lts/*'), true);
  assert.equal(satisfies('20.0.0', 'banana'), null);
});

test('durations: 2w, 3d and friends', () => {
  assert.equal(normalizeSince('2w'), '2 weeks ago');
  assert.equal(normalizeSince('1d'), '1 day ago');
  assert.equal(normalizeSince('3 months'), '3 months ago');
  assert.equal(normalizeSince('monday'), 'monday');
  const r = scratchRepo();
  r.write('a.txt', 'a');
  r.commit();
  const range = resolveRange(new Repo(r.dir), { range: '2w' });
  assert.equal(range.label, 'since 2 weeks ago');
});

test('doctor: wrong runtime, missing tools, missing packages and env keys', async () => {
  const r = scratchRepo();
  r.write('.nvmrc', '20\n');
  r.write('package.json', json({ name: 'app', engines: { node: '>=20' }, dependencies: { react: '^19.0.0', zod: '^3.0.0' }, devDependencies: { vitest: '^2.0.0' } }));
  r.write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  r.write('.env.example', 'DATABASE_URL=postgres://localhost/app\nSTRIPE_KEY=\nPORT=3000\n');
  r.write('Makefile', 'dev:\n\techo hi\n');
  r.write('node_modules/react/package.json', json({ name: 'react', version: '18.3.1' }));
  r.write('node_modules/vitest/package.json', json({ name: 'vitest', version: '2.1.0' }));
  r.write('.env', 'DATABASE_URL=postgres://localhost/app\n');
  r.write('.gitignore', 'node_modules\n.env\n');
  r.commit();

  const report = await doctor(r, { node: 'v18.19.0', make: 'GNU Make 4.3', corepack: '0.29.0' });
  const node = check(report, 'Node.js');
  assert.equal(node.status, 'fail');
  assert.match(node.detail, /\.nvmrc wants 20/);
  assert.equal(node.commands[0].run, 'nvm install');

  const pnpm = check(report, 'pnpm is not installed');
  assert.equal(pnpm.status, 'fail');
  assert.equal(pnpm.commands[0].run, 'corepack enable pnpm');
  assert.equal(check(report, 'make').status, 'ok');

  const deps = check(report, 'JavaScript packages');
  assert.equal(deps.status, 'fail');
  assert.deepEqual(deps.items.map((i) => i.text), ['zod', 'react 18.3.1 (wants ^19.0.0)']);
  assert.deepEqual(deps.commands[0], { run: 'pnpm install', cwd: '.' });

  const env = check(report, '.env');
  assert.equal(env.status, 'fail');
  assert.deepEqual(env.items.map((i) => i.text), ['STRIPE_KEY', 'PORT']);
  assert.equal(report.counts.fail, 4);

  // The append fix writes the keys.
  env.commands[0].action();
  assert.match(r.read('.env'), /STRIPE_KEY=\nPORT=3000/);

  const text = renderDoctor(report);
  assert.match(text, /4 problems/);
  assert.match(text, /catchup doctor --fix/);
});

test('doctor: a healthy project is ready to go', async () => {
  const r = scratchRepo();
  r.write('.python-version', '3.12\n');
  r.write('pyproject.toml', '[project]\nname = "x"\nrequires-python = ">=3.11"\n');
  r.write('uv.lock', 'version = 1\n');
  r.write('.venv/pyvenv.cfg', 'home = /usr/bin\n');
  r.write('.gitignore', '.venv\n');
  r.commit();
  const report = await doctor(r, { python3: 'Python 3.12.4', uv: 'uv 0.5.0' });
  assert.equal(report.counts.fail, 0, JSON.stringify(report.checks, null, 2));
  assert.equal(check(report, 'Python 3.12.4').detail, 'matches .python-version, pyproject.toml');
  assert.match(renderDoctor(report), /Ready to go/);
});

test('doctor: python version mismatch suggests uv, missing venv is a warning', async () => {
  const r = scratchRepo();
  r.write('.python-version', '3.12\n');
  r.write('requirements.txt', 'flask==3.0.0\n');
  r.commit();
  const report = await doctor(r, { python3: 'Python 3.9.6', uv: 'uv 0.5.0' });
  const py = check(report, 'Python 3.9.6');
  assert.equal(py.status, 'fail');
  assert.equal(py.commands[0].run, 'uv python install 3.12');
  const venv = check(report, 'Python environment');
  assert.equal(venv.status, 'warn');
  assert.match(venv.commands[0].run, /python3 -m venv \.venv/);
});

test('doctor: stale installs, submodules, hooks and busy ports', async () => {
  const sub = scratchRepo();
  sub.write('lib.txt', 'lib');
  sub.commit();

  const r = scratchRepo();
  r.write('package.json', json({ name: 'app', dependencies: { left: '1.0.0' } }));
  r.write('package-lock.json', json({ lockfileVersion: 3 }));
  r.write('node_modules/left/package.json', json({ version: '1.0.0' }));
  r.write('node_modules/.package-lock.json', '{}');
  r.write('.pre-commit-config.yaml', 'repos: []\n');
  r.write('.env', 'PORT=4321\n');
  r.write('.gitignore', 'node_modules\n.env\n');
  r.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.dir, 'vendor-lib');
  r.commit();
  // Simulate an old install: the lockfile is newer than the install marker.
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(path.join(r.dir, 'node_modules/.package-lock.json'), old, old);
  // A fresh clone would not have the submodule checked out.
  r.git('submodule', 'deinit', '-q', '--all', '--force');

  const report = await doctor(r, { node: 'v22.1.0', npm: '10.0.0', 'pre-commit': 'pre-commit 3.7.0' }, { portInUse: async (p) => p === 4321 });
  assert.equal(check(report, 'JavaScript packages').status, 'warn');
  assert.match(check(report, 'JavaScript packages').detail, /changed .* after your last install/);
  const subs = check(report, 'git submodules');
  assert.equal(subs.status, 'fail');
  assert.deepEqual(subs.items.map((i) => i.text), ['vendor-lib']);
  assert.equal(check(report, 'pre-commit git hooks').status, 'warn');
  const ports = check(report, 'already in use');
  assert.deepEqual(ports.items.map((i) => i.text), ['port 4321']);
});

test('doctor: team rules from .catchuprc.json', async () => {
  const r = scratchRepo();
  r.write('.catchuprc.json', json({ doctor: [
    { name: 'certs are generated', check: 'test -f certs/dev.pem', fix: 'mkdir -p certs && touch certs/dev.pem' },
    { name: 'always fine', check: 'true' },
  ] }));
  r.commit();
  const report = await doctor(r, {}, { config: JSON.parse(r.read('.catchuprc.json')) });
  assert.equal(check(report, 'certs are generated').status, 'fail');
  assert.equal(check(report, 'always fine').status, 'ok');

  // setup = doctor --fix: runs the fix, checks again, exits 0.
  const res = runCli(['setup', '--yes'], r.dir);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.ok(fs.existsSync(path.join(r.dir, 'certs/dev.pem')));
  assert.match(res.stdout, /Ready to go/);
});

test('doctor CLI: exit code 1 on problems, JSON output', () => {
  const r = scratchRepo();
  r.write('.env.example', 'SECRET=\n');
  r.commit();
  const res = runCli(['doctor', '--json'], r.dir);
  assert.equal(res.status, 1);
  const out = JSON.parse(res.stdout);
  assert.equal(out.kind, 'doctor');
  assert.equal(out.checks[0].title, '.env');
  assert.equal(out.checks[0].commands[0].display, 'cp .env.example .env');
});

test('digest: releases, highlights, people, renames and new folders', () => {
  const r = scratchRepo();
  r.write('src/app.js', 'app');
  r.write('README.md', 'hi');
  const a = r.commit('initial', 'Sam');
  r.git('tag', 'v1.0.0');
  r.write('src/payments/stripe.js', 'stripe');
  r.commit('feat(payments): Stripe checkout', 'Aisha');
  r.write('src/payments/stripe.js', 'stripe v2');
  r.commit('fix(payments): retry failed webhooks', 'Aisha');
  r.git('mv', 'src/app.js', 'src/main.js');
  r.commit('refactor: rename app entry', 'Lee');
  r.write('src/api.js', 'api');
  r.commit('feat(api)!: drop v1 endpoints', 'Lee');
  r.write('docs/guide.md', 'guide');
  r.commit('Add a getting started guide', 'Sam');
  r.git('tag', 'v2.0.0');
  r.write('deps.txt', 'x');
  r.commit('chore(deps): bump things', 'dependabot[bot]');

  const repo = new Repo(r.dir);
  const to = repo.resolve('HEAD');
  const d = buildDigest(repo, { from: a, to });
  assert.equal(d.commits, 6);
  assert.deepEqual(d.releases.map((x) => x.name), ['v2.0.0']);
  assert.deepEqual(d.breaking.map((x) => x.text), ['drop v1 endpoints']);
  const group = (id) => d.highlights.find((g) => g.id === id).items.map((x) => x.text);
  assert.deepEqual(group('new').sort(), ['Add a getting started guide', 'Stripe checkout']);
  assert.deepEqual(group('fixed'), ['retry failed webhooks']);
  assert.deepEqual(d.renamed, [{ from: 'src/app.js', to: 'src/main.js' }]);
  assert.ok(d.newDirs.includes('docs'));
  assert.ok(d.newDirs.includes('src/payments'));
  const aisha = d.people.find((p) => p.name === 'Aisha');
  assert.equal(aisha.commits, 2);
  assert.deepEqual(aisha.areas, ['src/payments']);
  assert.equal(d.people.find((p) => p.name === 'dependabot[bot]').bot, true);

  const report = analyze(repo, { from: a, to, label: 'test' });
  const text = renderDigest(d, report);
  assert.match(text, /RELEASES[\s\S]*v2\.0\.0/);
  assert.match(text, /BREAKING[\s\S]*drop v1 endpoints/);
  assert.match(text, /plus dependabot\[bot\] \(1\)/);
  const md = renderDigestMarkdown(d, report);
  assert.match(md, /<!-- catchup-digest -->/);
  assert.match(md, /\| Aisha \| 2 \| `src\/payments` \|/);
  assert.doesNotMatch(md, /<!-- catchup-report -->/);
});

test('digest CLI and the demo', () => {
  const { dir } = buildDemoRepo();
  const res = runCli(['digest', 'HEAD~6', '--markdown'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /### 📰 catchup digest/);
  assert.match(res.stdout, /What to run after pulling[\s\S]*npm install/);
  const demo = runCli(['demo', 'digest'], dir);
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /WHO WORKED ON WHAT/);
});

test('portInUse sees a real listener', async () => {
  const { portInUse } = await import('../src/doctor.js');
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  assert.equal(await portInUse(port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await portInUse(port), false);
});
