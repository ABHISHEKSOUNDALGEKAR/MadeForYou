import {
  parseTomlLock,
  parseRequirements,
  parsePipfileLock,
  parseGoMod,
  parseGemfileLock,
  parseComposerLock,
  parsePubspecLock,
  parseMixLock,
  parsePackageResolved,
  parsePodfileLock,
} from '../parsers.js';
import { baseOf, dirOf, joinPath, diffVersionMaps, summarizeCounts } from '../util.js';

/**
 * Every non-JavaScript package ecosystem catchup understands.
 *  files:  basenames (or a RegExp on the basename) that belong to the ecosystem
 *  lock:   the file whose diff gives exact resolved versions (preferred)
 *  parse:  parser for `lock` (or for the manifest when there is no lock)
 *  when:   optional extra check that the ecosystem really applies in that folder
 *  run:    install command, or a function of the folder context
 */
export const ECOSYSTEMS = [
  { name: 'Poetry', files: ['poetry.lock', 'pyproject.toml'], lock: 'poetry.lock', parse: parseTomlLock, run: 'poetry install' },
  { name: 'uv', files: ['uv.lock', 'pyproject.toml'], lock: 'uv.lock', parse: parseTomlLock, run: 'uv sync' },
  { name: 'PDM', files: ['pdm.lock', 'pyproject.toml'], lock: 'pdm.lock', parse: parseTomlLock, run: 'pdm install' },
  { name: 'Pipenv', files: ['Pipfile.lock', 'Pipfile'], lock: 'Pipfile.lock', parse: parsePipfileLock, run: 'pipenv install --dev' },
  {
    name: 'pip',
    files: /^(requirements[\w.-]*\.txt|requirements\.in)$/,
    perFile: true,
    parse: parseRequirements,
    run: (file) => `pip install -r ${baseOf(file)}`,
  },
  {
    name: 'pip',
    files: ['pyproject.toml', 'setup.py', 'setup.cfg'],
    // Only when no other Python lock manager owns this folder.
    unless: ['poetry.lock', 'uv.lock', 'pdm.lock', 'Pipfile'],
    run: 'pip install -e .',
  },
  { name: 'Cargo', files: ['Cargo.lock', 'Cargo.toml'], lock: 'Cargo.lock', parse: parseTomlLock, run: 'cargo build' },
  { name: 'Go modules', files: ['go.mod', 'go.sum', 'go.work'], lock: 'go.mod', parse: parseGoMod, run: 'go mod download' },
  { name: 'Bundler', files: ['Gemfile.lock', 'Gemfile'], lock: 'Gemfile.lock', parse: parseGemfileLock, run: 'bundle install' },
  { name: 'Composer', files: ['composer.lock', 'composer.json'], lock: 'composer.lock', parse: parseComposerLock, run: 'composer install' },
  {
    name: 'Dart pub',
    files: ['pubspec.lock', 'pubspec.yaml'],
    lock: 'pubspec.lock',
    parse: parsePubspecLock,
    run: (file, ctx, dir) => (/\bflutter:/.test(ctx.show('to', joinPath(dir, 'pubspec.yaml')) || '') ? 'flutter pub get' : 'dart pub get'),
  },
  { name: 'Mix', files: ['mix.lock', 'mix.exs'], lock: 'mix.lock', parse: parseMixLock, run: 'mix deps.get' },
  { name: 'SwiftPM', files: ['Package.resolved', 'Package.swift'], lock: 'Package.resolved', parse: parsePackageResolved, run: 'swift package resolve' },
  { name: 'CocoaPods', files: ['Podfile.lock', 'Podfile'], lock: 'Podfile.lock', parse: parsePodfileLock, run: 'pod install' },
  { name: 'Deno', files: ['deno.lock', 'deno.json', 'deno.jsonc'], run: 'deno install' },
  { name: '.NET', files: /\.(csproj|fsproj|vbproj|sln)$|^(packages\.lock\.json|Directory\.Packages\.props|global\.json)$/, run: 'dotnet restore' },
  { name: 'Maven', files: ['pom.xml'], run: 'mvn -q dependency:resolve' },
  {
    name: 'Gradle',
    files: /^((build|settings)\.gradle(\.kts)?|libs\.versions\.toml|gradle\.lockfile|gradle-wrapper\.properties)$/,
    run: './gradlew --refresh-dependencies dependencies',
    manual: true,
    hint: 'or re-sync the project in your IDE',
  },
  { name: 'Terraform', files: ['.terraform.lock.hcl'], run: 'terraform init -upgrade' },
];

function matchesFiles(eco, base) {
  return eco.files instanceof RegExp ? eco.files.test(base) : eco.files.includes(base);
}

function applies(eco, ctx, dir) {
  if (eco.lock && eco.files.includes('pyproject.toml')) {
    // Python lock managers share pyproject.toml: only claim folders that use their lockfile.
    return ctx.existsAt('to', joinPath(dir, eco.lock)) || ctx.existsAt('from', joinPath(dir, eco.lock));
  }
  if (eco.unless) return !eco.unless.some((f) => ctx.existsAt('to', joinPath(dir, f)));
  return true;
}

export default {
  id: 'ecosystems',
  detect(ctx) {
    const findings = [];
    const claimed = new Set();
    for (const eco of ECOSYSTEMS) {
      const hits = ctx.changes.filter((c) => !claimed.has(c.path) && !/(^|\/)(node_modules|vendor|\.venv|target)\//.test(c.path) && matchesFiles(eco, baseOf(c.path)));
      if (!hits.length) continue;

      const groups = new Map();
      for (const c of hits) {
        const key = eco.perFile ? c.path : dirOf(c.path);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
      }

      for (const [key, changes] of groups) {
        const dir = eco.perFile ? dirOf(key) : key;
        if (!applies(eco, ctx, dir)) continue;
        changes.forEach((c) => claimed.add(c.path));

        let items = [];
        let summary;
        const source = eco.perFile ? changes[0] : eco.lock && changes.find((c) => baseOf(c.path) === eco.lock);
        if (source && eco.parse) {
          const before = eco.parse(ctx.show('from', source.oldPath)) || {};
          const after = eco.parse(ctx.show('to', source.path)) || {};
          const d = diffVersionMaps(before, after);
          if (source.status === 'A' && !Object.keys(before).length && d.items.length > 5) {
            // A brand-new lockfile: listing every package is noise.
            items = [{ kind: 'add', text: `${baseOf(source.path)} added`, note: `${d.items.length} packages` }];
          } else {
            items = d.items;
            summary = summarizeCounts(d.counts) || undefined;
          }
        }
        if (!items.length) items = changes.map((c) => ({ kind: 'info', text: `${baseOf(c.path)} ${c.status === 'A' ? 'added' : c.status === 'D' ? 'removed' : 'changed'}` }));

        const run = typeof eco.run === 'function' ? eco.run(key, ctx, dir) : eco.run;
        findings.push({
          category: 'Dependencies',
          title: eco.perFile ? `${eco.name} (${baseOf(key)})` : `${eco.name} packages`,
          scope: dir,
          summary,
          level: 'action',
          items,
          commands: [{ run, cwd: dir, manual: !!eco.manual, why: eco.hint }],
        });
      }
    }
    return findings;
  },
};
