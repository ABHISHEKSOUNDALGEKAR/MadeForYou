import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTomlLock,
  parseRequirements,
  parseGoMod,
  parseGemfileLock,
  parseComposerLock,
  parsePubspecLock,
  parseMixLock,
  parsePackageResolved,
  parsePodfileLock,
  parseNpmLock,
  parseDotenv,
  parseToolVersions,
  parseComposeServices,
  parseMakeTargets,
  parseJustRecipes,
} from '../src/parsers.js';
import { globToRegExp, isMajorBump, diffVersionMaps } from '../src/util.js';
import { MIGRATION_FRAMEWORKS } from '../src/detectors/database.js';
import { localEnvFor } from '../src/detectors/env.js';

test('toml lockfiles (Cargo, Poetry, uv)', () => {
  const text = `version = 3\n\n[[package]]\nname = "serde"\nversion = "1.0.200"\n\n[[package]]\nname = "tokio"\nversion = "1.37.0"\nsource = "registry"\n`;
  assert.deepEqual(parseTomlLock(text), { serde: '1.0.200', tokio: '1.37.0' });
  assert.equal(parseTomlLock(null), null);
});

test('requirements.txt', () => {
  const text = `# comment\nDjango==5.0.4\nrequests>=2.31  # http\n-r base.txt\nuvicorn[standard]==0.29.0 ; python_version > "3.8"\nblack\n`;
  assert.deepEqual(parseRequirements(text), { django: '5.0.4', requests: '>=2.31', uvicorn: '0.29.0', black: '*' });
});

test('go.mod', () => {
  const text = `module example.com/x\n\ngo 1.22\n\nrequire github.com/a/b v1.2.3\n\nrequire (\n\tgithub.com/c/d v0.4.0 // indirect\n\tgolang.org/x/text v0.14.0\n)\n`;
  assert.deepEqual(parseGoMod(text), { 'github.com/a/b': 'v1.2.3', 'github.com/c/d': 'v0.4.0', 'golang.org/x/text': 'v0.14.0' });
});

test('Gemfile.lock, composer.lock, pubspec.lock, mix.lock, Package.resolved, Podfile.lock', () => {
  assert.deepEqual(parseGemfileLock(`GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (3.0.9)\n    rails (7.1.3)\n      rack (>= 2.2.4)\n`), { rack: '3.0.9', rails: '7.1.3' });
  assert.deepEqual(parseComposerLock(JSON.stringify({ packages: [{ name: 'laravel/framework', version: 'v11.0.0' }], 'packages-dev': [{ name: 'phpunit/phpunit', version: '11.1.0' }] })), { 'laravel/framework': 'v11.0.0', 'phpunit/phpunit': '11.1.0' });
  assert.deepEqual(parsePubspecLock(`packages:\n  http:\n    dependency: "direct main"\n    version: "1.2.1"\n  path:\n    version: "1.9.0"\n`), { http: '1.2.1', path: '1.9.0' });
  assert.deepEqual(parseMixLock(`%{\n  "jason": {:hex, :jason, "1.4.1", "af1504e3", [:mix], [], "hexpm"},\n  "plug": {:hex, :plug, "1.15.3", "abc", [:mix], [], "hexpm"},\n}\n`), { jason: '1.4.1', plug: '1.15.3' });
  assert.deepEqual(parsePackageResolved(JSON.stringify({ pins: [{ identity: 'alamofire', state: { version: '5.9.1' } }], version: 2 })), { alamofire: '5.9.1' });
  assert.deepEqual(parsePodfileLock(`PODS:\n  - Alamofire (5.9.1)\n  - Firebase/Core (10.24.0):\n    - FirebaseCore\n`), { Alamofire: '5.9.1', 'Firebase/Core': '10.24.0' });
});

test('package-lock.json only lists top-level packages', () => {
  const lock = { lockfileVersion: 3, packages: { '': {}, 'node_modules/a': { version: '1.0.0' }, 'node_modules/a/node_modules/b': { version: '2.0.0' } } };
  assert.deepEqual(parseNpmLock(JSON.stringify(lock)), { a: '1.0.0' });
});

test('dotenv', () => {
  const env = parseDotenv(`# hi\nA=1\nexport B="two words"\nC= # empty\nD='x#y'\n`);
  assert.deepEqual([...env], [['A', '1'], ['B', 'two words'], ['C', ''], ['D', 'x#y']]);
  assert.equal(localEnvFor('.env.example'), '.env');
  assert.equal(localEnvFor('apps/web/.env.local.example'), 'apps/web/.env.local');
  assert.equal(localEnvFor('env.sample'), '.env');
});

test('.tool-versions, compose services, make and just', () => {
  assert.deepEqual(parseToolVersions('nodejs 22.1.0\npython 3.12.2 3.11.8 # two\n'), { nodejs: '22.1.0', python: '3.12.2 3.11.8' });
  const compose = `version: "3"\nservices:\n  web:\n    build: .\n  db:\n    image: postgres:16\n    environment:\n      image: not-this\nvolumes:\n  data:\n`;
  assert.deepEqual(parseComposeServices(compose), { web: '', db: 'postgres:16' });
  assert.deepEqual([...parseMakeTargets('.PHONY: a\nbuild: deps\n\tgo build\nX := 1\ntest:\n')], ['build', 'test']);
  assert.deepEqual([...parseJustRecipes('set shell := ["bash"]\ndefault:\n  just --list\nbuild target="x":\n  cargo build\n')], ['default', 'build']);
});

test('globs', () => {
  assert.ok(globToRegExp('*.graphql').test('src/api/schema.graphql'));
  assert.ok(globToRegExp('assets/**').test('assets/icons/a.svg'));
  assert.ok(globToRegExp('src/**/*.{ts,tsx}').test('src/a/b/c.tsx'));
  assert.ok(globToRegExp('src/**/*.ts').test('src/c.ts'));
  assert.ok(!globToRegExp('src/*.ts').test('src/a/c.ts'));
});

test('version maps and major bumps', () => {
  assert.ok(isMajorBump('^18.2.0', '19.0.0'));
  assert.ok(isMajorBump('0.3.1', '0.4.0'));
  assert.ok(!isMajorBump('1.2.0', '1.9.9'));
  const { items, counts } = diffVersionMaps({ a: '1.0.0', b: '1.0.0', c: '2.0.0' }, { a: '2.0.0', c: '2.0.0', d: '0.1.0' });
  assert.deepEqual(counts, { added: 1, removed: 1, upgraded: 1, downgraded: 0, changed: 0 });
  assert.equal(items[0].note, 'major');
});

test('migration frameworks are recognized', () => {
  const which = (p) => (MIGRATION_FRAMEWORKS.find((f) => f.re.test(p)) || {}).name;
  assert.equal(which('prisma/migrations/20240101_init/migration.sql'), 'Prisma');
  assert.equal(which('db/migrate/20240101000000_create_users.rb'), 'Rails');
  assert.equal(which('shop/migrations/0007_order_status.py'), 'Django');
  assert.equal(which('alembic/versions/3f2a_add_index.py'), 'Alembic');
  assert.equal(which('database/migrations/2024_01_01_000000_create_users_table.php'), 'Laravel');
  assert.equal(which('supabase/migrations/20240101_init.sql'), 'Supabase');
  assert.equal(which('src/main/resources/db/migration/V2__add_email.sql'), 'Flyway');
  assert.equal(which('priv/repo/migrations/20240101_create_posts.exs'), 'Ecto');
  assert.equal(which('Data/Migrations/20240101120000_Init.cs'), 'Entity Framework');
  assert.equal(which('Data/Migrations/20240101120000_Init.Designer.cs'), undefined);
  assert.equal(which('src/components/Button.tsx'), undefined);
});
