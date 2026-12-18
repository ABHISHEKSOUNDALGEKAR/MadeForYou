import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseDotenv, parseToolVersions, parseMiseToml, parseGoDirective, parseComposeServices, parseJsonc } from './parsers.js';
import { TEMPLATE_RE, localEnvFor, appendToEnv } from './detectors/env.js';
import { satisfies } from './semver.js';
import { baseOf, dirOf, joinPath, safeJson, parseVersion, plural, relativeTime } from './util.js';

/**
 * catchup doctor: does this machine have what this repository needs, right now?
 *
 * Every check returns { category, title, status, detail?, items?, commands? } where
 * status is 'ok', 'fail' (it won't work), 'warn' (it might not work) or 'info'.
 */

export const DOCTOR_ORDER = ['Runtime', 'Tools', 'Dependencies', 'Environment', 'Repository', 'Services', 'Editor', 'Project rules'];

const SKIP_DIRS = /(^|\/)(node_modules|vendor|\.venv|venv|dist|build|target|Pods|\.git)\//;
const IS_WINDOWS = process.platform === 'win32';

/** Run `bin args` and report whether it worked and which version it printed. */
export function probe(bin, args = ['--version'], { cwd, timeout = 8000 } = {}) {
  const res = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    timeout,
    shell: IS_WINDOWS,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', CI: process.env.CI || '' },
  });
  if (res.error || res.status === null) return { ok: false, found: res.error ? res.error.code !== 'ENOENT' : true, out: '', version: null, timedOut: !!(res.error && res.error.code === 'ETIMEDOUT') };
  const out = `${res.stdout || ''}${res.stderr || ''}`;
  const version = (out.match(/(\d+\.\d+(?:\.\d+)?)/) || [])[1] || null;
  // On Windows the shell reports a missing command as exit code 1 with a message.
  const missing = IS_WINDOWS && res.status !== 0 && /not recognized|cannot find/i.test(out);
  return { ok: res.status === 0, found: !missing, status: res.status, out, version };
}

export function portInUse(port, host = '127.0.0.1', timeout = 400) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

function makeContext(repo, { config = {}, options = {} } = {}) {
  const root = repo.root;
  const listed = (repo.run(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { allowFail: true }) || '').split('\0').filter(Boolean);
  const files = listed.filter((f) => !SKIP_DIRS.test(f));
  const fileSet = new Set(files);
  const probes = new Map();
  const tool = (bin, args = ['--version'], opts) => {
    const key = `${bin} ${args.join(' ')}`;
    if (!probes.has(key)) probes.set(key, (options.probe || probe)(bin, args, { cwd: root, ...opts }));
    return probes.get(key);
  };
  const abs = (f) => path.join(root, f);
  return {
    repo,
    root,
    config,
    options,
    files,
    has: (f) => fileSet.has(f),
    // Files up to `depth` folders deep whose basename matches.
    find: (test, depth = 2) => files.filter((f) => f.split('/').length <= depth + 1 && (typeof test === 'function' ? test(baseOf(f)) : test.test(baseOf(f)))),
    read: (f) => repo.readLocal(f),
    exists: (f) => fs.existsSync(abs(f)),
    mtime: (f) => {
      try {
        return fs.statSync(abs(f)).mtimeMs;
      } catch {
        return null;
      }
    },
    tool,
    found: (bin, args) => tool(bin, args).found && tool(bin, args).ok,
    portInUse: options.portInUse || portInUse,
    env: options.env || process.env,
  };
}

const ok = (category, title, detail) => ({ category, title, status: 'ok', detail });

// ---------------------------------------------------------------------------
// Runtimes
// ---------------------------------------------------------------------------

const first = (t) => (t == null ? null : t.trim().split('\n')[0].trim() || null);

/** Turn an exact pin like "20.11.1" into the part that matters, like "20". */
function loosen(pin, parts) {
  if (!pin) return pin;
  if (/^[<>=^~*]|\|\||\s/.test(pin)) return pin;
  const v = String(pin).replace(/^v/, '').match(/^\d+(\.\d+){0,2}/);
  if (!v) return pin;
  return v[0].split('.').slice(0, parts).join('.');
}

function toolVersionsPins(ctx, names) {
  const out = [];
  const tv = parseToolVersions(ctx.read('.tool-versions'));
  if (tv) for (const n of names) if (tv[n]) out.push({ source: '.tool-versions', want: tv[n].split(' ')[0] });
  for (const f of ['mise.toml', '.mise.toml']) {
    const mt = parseMiseToml(ctx.read(f));
    if (mt) for (const n of names) if (mt[n]) out.push({ source: f, want: mt[n] });
  }
  return out;
}

const RUNTIMES = [
  {
    id: 'node',
    name: 'Node.js',
    probe: ['node', ['--version']],
    parts: 1,
    needed: (ctx) => ctx.has('package.json'),
    pins(ctx) {
      const pins = [];
      for (const f of ['.nvmrc', '.node-version']) {
        const v = first(ctx.read(f));
        if (v) pins.push({ source: f, want: v });
      }
      pins.push(...toolVersionsPins(ctx, ['nodejs', 'node']));
      const pkg = safeJson(ctx.read('package.json'));
      if (pkg && pkg.volta && pkg.volta.node) pins.push({ source: 'package.json volta', want: pkg.volta.node });
      if (pkg && pkg.engines && pkg.engines.node) pins.push({ source: 'package.json engines', want: pkg.engines.node, range: true });
      return pins;
    },
    fix(ctx, pin) {
      if (pin && /mise|tool-versions/.test(pin.source)) return versionManager(ctx);
      if (ctx.has('.nvmrc')) return { run: 'nvm install', manual: true, why: 'nvm reads .nvmrc' };
      if (ctx.found('fnm')) return { run: 'fnm use --install-if-missing', manual: true };
      if (ctx.found('volta')) return { run: `volta install node@${pin ? loosen(pin.want, 1) : 'lts'}` };
      return { label: `install Node.js ${pin ? pin.want : ''} from https://nodejs.org`.replace('  ', ' '), manual: true };
    },
  },
  {
    id: 'python',
    name: 'Python',
    probe: ['python3', ['--version']],
    fallback: ['python', ['--version']],
    parts: 2,
    needed: (ctx) => ['pyproject.toml', 'requirements.txt', 'Pipfile', 'setup.py', 'uv.lock', 'poetry.lock'].some((f) => ctx.has(f)),
    pins(ctx) {
      const pins = [];
      const pv = first(ctx.read('.python-version'));
      if (pv) pins.push({ source: '.python-version', want: pv });
      pins.push(...toolVersionsPins(ctx, ['python']));
      const rt = first(ctx.read('runtime.txt'));
      if (rt && /python-/.test(rt)) pins.push({ source: 'runtime.txt', want: rt.replace(/^python-/, '') });
      const pyproject = ctx.read('pyproject.toml') || '';
      const rp = pyproject.match(/^\s*requires-python\s*=\s*["']([^"']+)["']/m) || pyproject.match(/^\s*python\s*=\s*["']([^"']+)["']/m);
      if (rp) pins.push({ source: 'pyproject.toml', want: rp[1], range: true });
      return pins;
    },
    fix(ctx, pin) {
      if (pin && /mise|tool-versions/.test(pin.source)) return versionManager(ctx);
      if (ctx.found('uv')) return { run: `uv python install ${pin ? loosen(pin.want, 2).replace(/^[^\d]*/, '') : ''}`.trim() };
      if (ctx.has('.python-version') && ctx.found('pyenv')) return { run: 'pyenv install --skip-existing' };
      return { label: `install Python ${pin ? pin.want : ''} from https://www.python.org/downloads/`.replace('  ', ' '), manual: true };
    },
  },
  {
    id: 'ruby',
    name: 'Ruby',
    probe: ['ruby', ['--version']],
    parts: 2,
    needed: (ctx) => ctx.has('Gemfile'),
    pins(ctx) {
      const pins = [];
      const rv = first(ctx.read('.ruby-version'));
      if (rv) pins.push({ source: '.ruby-version', want: rv.replace(/^ruby-/, '') });
      pins.push(...toolVersionsPins(ctx, ['ruby']));
      const gm = (ctx.read('Gemfile') || '').match(/^\s*ruby\s+["']([^"']+)["']/m);
      if (gm) pins.push({ source: 'Gemfile', want: gm[1], range: /[<>~]/.test(gm[1]) });
      return pins;
    },
    fix(ctx, pin) {
      if (pin && /mise|tool-versions/.test(pin.source)) return versionManager(ctx);
      if (ctx.found('rbenv')) return { run: 'rbenv install --skip-existing' };
      return { label: `install Ruby ${pin ? pin.want : ''} (https://www.ruby-lang.org/en/documentation/installation/)`.replace('  ', ' '), manual: true };
    },
  },
  {
    id: 'go',
    name: 'Go',
    probe: ['go', ['version']],
    parts: 2,
    needed: (ctx) => ctx.has('go.mod') || ctx.has('go.work'),
    pins(ctx) {
      const pins = toolVersionsPins(ctx, ['golang', 'go']);
      const g = parseGoDirective(ctx.read('go.mod'));
      // The go directive is a minimum, and newer Go toolchains download older ones as needed.
      if (g) pins.push({ source: 'go.mod', want: `>=${g}`, range: true });
      return pins;
    },
    fix: (ctx, pin) => (pin && /mise|tool-versions/.test(pin.source) ? versionManager(ctx) : { label: 'install Go from https://go.dev/dl/', manual: true }),
  },
  {
    id: 'rust',
    name: 'Rust',
    probe: ['rustc', ['--version']],
    parts: 2,
    needed: (ctx) => ctx.has('Cargo.toml'),
    pins(ctx) {
      const pins = toolVersionsPins(ctx, ['rust']);
      const tc = ctx.read('rust-toolchain.toml') || ctx.read('rust-toolchain');
      const ch = tc && ((tc.match(/channel\s*=\s*"([^"]+)"/) || [])[1] || first(tc));
      if (ch && /^\d/.test(ch)) pins.push({ source: ctx.has('rust-toolchain.toml') ? 'rust-toolchain.toml' : 'rust-toolchain', want: ch });
      return pins;
    },
    fix: (ctx) => (ctx.found('rustup') ? { run: 'rustup show', why: 'installs the pinned toolchain' } : { label: 'install Rust from https://rustup.rs', manual: true }),
  },
  {
    id: 'java',
    name: 'Java',
    probe: ['java', ['-version']],
    parts: 1,
    needed: (ctx) => ['pom.xml', 'build.gradle', 'build.gradle.kts'].some((f) => ctx.has(f)),
    pins(ctx) {
      const pins = [];
      const jv = first(ctx.read('.java-version'));
      if (jv) pins.push({ source: '.java-version', want: jv });
      pins.push(...toolVersionsPins(ctx, ['java']));
      const sdk = (ctx.read('.sdkmanrc') || '').match(/^java=([\d.]+)/m);
      if (sdk) pins.push({ source: '.sdkmanrc', want: sdk[1] });
      return pins;
    },
    fix: (ctx, pin) => (ctx.has('.sdkmanrc') ? { run: 'sdk env install', manual: true } : pin && /mise|tool-versions/.test(pin.source) ? versionManager(ctx) : { label: 'install a JDK (https://adoptium.net)', manual: true }),
  },
  {
    id: 'bun',
    name: 'Bun',
    probe: ['bun', ['--version']],
    parts: 2,
    needed: (ctx) => ctx.has('bun.lock') || ctx.has('bun.lockb') || ctx.has('bunfig.toml'),
    pins(ctx) {
      const pins = [];
      const bv = first(ctx.read('.bun-version'));
      if (bv) pins.push({ source: '.bun-version', want: bv });
      return pins.concat(toolVersionsPins(ctx, ['bun']));
    },
    fix: (ctx) => (ctx.found('bun') ? { run: 'bun upgrade' } : { label: 'install Bun from https://bun.sh', manual: true }),
  },
  {
    id: 'deno',
    name: 'Deno',
    probe: ['deno', ['--version']],
    parts: 1,
    needed: (ctx) => ctx.has('deno.json') || ctx.has('deno.jsonc') || ctx.has('deno.lock'),
    pins: (ctx) => toolVersionsPins(ctx, ['deno']),
    fix: () => ({ label: 'install Deno from https://deno.com', manual: true }),
  },
  {
    id: 'terraform',
    name: 'Terraform',
    probe: ['terraform', ['version']],
    parts: 2,
    needed: () => false,
    pins(ctx) {
      const tv = first(ctx.read('.terraform-version'));
      return (tv ? [{ source: '.terraform-version', want: tv }] : []).concat(toolVersionsPins(ctx, ['terraform']));
    },
    fix: (ctx) => (ctx.found('tfenv') ? { run: 'tfenv install' } : { label: 'install Terraform (https://developer.hashicorp.com/terraform/install)', manual: true }),
  },
];

function versionManager(ctx) {
  if (ctx.found('mise')) return { run: 'mise install' };
  if (ctx.found('asdf')) return { run: 'asdf install' };
  return { label: 'install mise (https://mise.jdx.dev) and run `mise install`', manual: true };
}

function checkRuntimes(ctx) {
  const checks = [];
  for (const rt of RUNTIMES) {
    const pins = rt.pins(ctx);
    if (!pins.length && !rt.needed(ctx)) continue;
    let p = ctx.tool(...rt.probe);
    if (!(p.ok && p.found) && rt.fallback) p = ctx.tool(...rt.fallback);
    const have = p.ok && p.found ? p.version : null;
    const pin = pins[0];
    if (!have) {
      checks.push({ category: 'Runtime', title: `${rt.name} is not installed`, status: 'fail', detail: pin ? `${pin.source} wants ${pin.want}` : `needed by this project`, commands: [rt.fix(ctx, pin)] });
      continue;
    }
    const wrong = [];
    for (const pn of pins) {
      const range = pn.range ? pn.want : loosen(pn.want, rt.parts);
      const r = satisfies(have, range);
      if (r === false) wrong.push(pn);
    }
    if (wrong.length) {
      const w = wrong[0];
      checks.push({
        category: 'Runtime',
        title: `${rt.name} ${have}`,
        status: 'fail',
        detail: `${w.source} wants ${w.want}`,
        items: wrong.slice(1).map((x) => ({ kind: 'warn', text: `${x.source} wants ${x.want}` })),
        commands: [rt.fix(ctx, w)],
      });
    } else {
      checks.push(ok('Runtime', `${rt.name} ${have}`, pins.length ? `matches ${pins.map((x) => x.source).join(', ')}` : undefined));
    }
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Tools: package managers, task runners and friends
// ---------------------------------------------------------------------------

function packageManagerField(ctx) {
  const pkg = safeJson(ctx.read('package.json'));
  const pm = pkg && typeof pkg.packageManager === 'string' ? pkg.packageManager.match(/^(npm|pnpm|yarn|bun)@(\d[^+]*)/) : null;
  return pm ? { name: pm[1], version: pm[2] } : null;
}

const viaCorepack = (ctx, name) =>
  ctx.found('corepack') ? { run: `corepack enable ${name}`, why: `uses the ${name} version pinned in package.json` } : { run: `npm install --global ${name}` };

const TOOLS = [
  { bin: 'pnpm', when: (ctx) => ctx.find(/^pnpm-(lock|workspace)\.yaml$/).length > 0 || (packageManagerField(ctx) || {}).name === 'pnpm', fix: (ctx) => viaCorepack(ctx, 'pnpm') },
  { bin: 'yarn', when: (ctx) => ctx.find((b) => b === 'yarn.lock').length > 0 || (packageManagerField(ctx) || {}).name === 'yarn', fix: (ctx) => viaCorepack(ctx, 'yarn') },
  { bin: 'npm', when: (ctx) => ctx.has('package-lock.json'), hint: 'it comes with Node.js (https://nodejs.org)' },
  { bin: 'bundle', name: 'Bundler', when: (ctx) => ctx.find((b) => b === 'Gemfile').length > 0, fix: () => ({ run: 'gem install bundler' }) },
  { bin: 'composer', name: 'Composer', when: (ctx) => ctx.find((b) => b === 'composer.json').length > 0, hint: 'https://getcomposer.org/download/' },
  { bin: 'poetry', name: 'Poetry', when: (ctx) => ctx.find((b) => b === 'poetry.lock').length > 0, hint: 'pipx install poetry' },
  { bin: 'uv', when: (ctx) => ctx.find((b) => b === 'uv.lock').length > 0, hint: 'https://docs.astral.sh/uv/getting-started/installation/' },
  { bin: 'pdm', name: 'PDM', when: (ctx) => ctx.find((b) => b === 'pdm.lock').length > 0, hint: 'pipx install pdm' },
  { bin: 'pipenv', name: 'Pipenv', when: (ctx) => ctx.find((b) => b === 'Pipfile').length > 0, hint: 'pipx install pipenv' },
  { bin: 'cargo', name: 'Cargo', when: (ctx) => ctx.find((b) => b === 'Cargo.toml').length > 0, hint: 'https://rustup.rs' },
  { bin: 'dotnet', name: '.NET SDK', when: (ctx) => ctx.find(/\.(csproj|fsproj|sln)$/).length > 0, hint: 'https://dotnet.microsoft.com/download' },
  { bin: 'mvn', name: 'Maven', when: (ctx) => ctx.has('pom.xml') && !ctx.has('mvnw'), hint: 'https://maven.apache.org/install.html' },
  { bin: 'gradle', name: 'Gradle', when: (ctx) => (ctx.has('build.gradle') || ctx.has('build.gradle.kts')) && !ctx.has('gradlew'), hint: 'https://gradle.org/install/' },
  { bin: 'flutter', name: 'Flutter', when: (ctx) => /^\s*flutter:/m.test(ctx.read('pubspec.yaml') || ''), hint: 'https://docs.flutter.dev/get-started/install' },
  { bin: 'dart', name: 'Dart', when: (ctx) => ctx.has('pubspec.yaml') && !/^\s*flutter:/m.test(ctx.read('pubspec.yaml') || ''), hint: 'https://dart.dev/get-dart' },
  { bin: 'mix', name: 'Elixir', when: (ctx) => ctx.has('mix.exs'), hint: 'https://elixir-lang.org/install.html' },
  { bin: 'swift', name: 'Swift', when: (ctx) => ctx.has('Package.swift'), hint: 'https://www.swift.org/install/' },
  { bin: 'pod', name: 'CocoaPods', when: (ctx) => ctx.find((b) => b === 'Podfile').length > 0, fix: () => ({ run: 'gem install cocoapods' }) },
  { bin: 'make', when: (ctx) => ctx.has('Makefile') || ctx.has('makefile') || ctx.has('GNUmakefile'), hint: IS_WINDOWS ? 'winget install GnuWin32.Make' : 'xcode-select --install (macOS) or your package manager' },
  { bin: 'just', when: (ctx) => ctx.has('justfile') || ctx.has('Justfile') || ctx.has('.justfile'), hint: 'https://just.systems' },
  { bin: 'task', name: 'Task', when: (ctx) => ctx.has('Taskfile.yml') || ctx.has('Taskfile.yaml'), args: ['--version'], hint: 'https://taskfile.dev/installation/' },
  { bin: 'docker', name: 'Docker', when: (ctx) => composeFiles(ctx).length > 0 || ctx.has('.devcontainer/devcontainer.json'), hint: 'https://docs.docker.com/get-docker/' },
  { bin: 'mise', when: (ctx) => ctx.has('mise.toml') || ctx.has('.mise.toml'), hint: 'https://mise.jdx.dev/getting-started.html' },
  { bin: 'asdf', when: (ctx) => ctx.has('.tool-versions') && !ctx.has('mise.toml') && !ctx.has('.mise.toml') && !ctx.found('mise'), hint: 'https://asdf-vm.com/guide/getting-started.html (or use mise)' },
  { bin: 'direnv', when: (ctx) => ctx.has('.envrc'), args: ['version'], hint: 'https://direnv.net/docs/installation.html' },
  { bin: 'nix', when: (ctx) => ctx.has('flake.nix') || ctx.has('shell.nix'), hint: 'https://nixos.org/download/' },
  { bin: 'devbox', when: (ctx) => ctx.has('devbox.json'), args: ['version'], hint: 'https://www.jetify.com/devbox/docs/installing_devbox/' },
  { bin: 'pre-commit', when: (ctx) => ctx.has('.pre-commit-config.yaml') || ctx.has('.pre-commit-config.yml'), hint: 'pipx install pre-commit' },
  { bin: 'conda', when: (ctx) => (ctx.has('environment.yml') || ctx.has('environment.yaml')) && !ctx.found('mamba') && !ctx.found('micromamba'), hint: 'https://docs.conda.io/projects/miniconda/' },
  { bin: 'pixi', when: (ctx) => ctx.has('pixi.toml') || ctx.has('pixi.lock'), hint: 'https://pixi.sh' },
  { bin: 'Rscript', name: 'R', when: (ctx) => ctx.has('renv.lock') || ctx.has('DESCRIPTION') && /^Package:/m.test(ctx.read('DESCRIPTION') || ''), hint: 'https://cran.r-project.org' },
  { bin: 'julia', name: 'Julia', when: (ctx) => ctx.has('Manifest.toml') || ctx.has('JuliaProject.toml') || /^uuid\s*=/m.test(ctx.read('Project.toml') || ''), hint: 'https://julialang.org/downloads/ (juliaup)' },
  { bin: 'sbt', when: (ctx) => ctx.has('build.sbt'), args: ['--script-version'], hint: 'https://www.scala-sbt.org/download/' },
  { bin: 'clojure', name: 'Clojure CLI', when: (ctx) => ctx.has('deps.edn'), hint: 'https://clojure.org/guides/install_clojure' },
  { bin: 'lein', name: 'Leiningen', when: (ctx) => ctx.has('project.clj'), hint: 'https://leiningen.org' },
  { bin: 'stack', name: 'Stack', when: (ctx) => ctx.has('stack.yaml'), hint: 'https://docs.haskellstack.org (or ghcup)' },
  { bin: 'cabal', name: 'Cabal', when: (ctx) => !ctx.has('stack.yaml') && (ctx.has('cabal.project') || ctx.find(/\.cabal$/, 0).length > 0), hint: 'https://www.haskell.org/ghcup/' },
  { bin: 'opam', when: (ctx) => ctx.find(/\.opam$|^dune-project$/, 0).length > 0, hint: 'https://opam.ocaml.org/doc/Install.html' },
  { bin: 'gleam', name: 'Gleam', when: (ctx) => ctx.has('gleam.toml'), hint: 'https://gleam.run/getting-started/installing/' },
  { bin: 'rebar3', when: (ctx) => ctx.has('rebar.config'), args: ['version'], hint: 'https://rebar3.org' },
  { bin: 'zig', name: 'Zig', when: (ctx) => ctx.has('build.zig'), args: ['version'], hint: 'https://ziglang.org/download/' },
  { bin: 'cmake', name: 'CMake', when: (ctx) => ctx.has('CMakeLists.txt'), hint: 'https://cmake.org/download/' },
  { bin: 'conan', name: 'Conan', when: (ctx) => ctx.has('conanfile.txt') || ctx.has('conanfile.py'), hint: 'pipx install conan' },
  { bin: 'vcpkg', when: (ctx) => ctx.has('vcpkg.json'), args: ['version'], hint: 'https://vcpkg.io/en/getting-started' },
  { bin: 'bazel', name: 'Bazel', when: (ctx) => ctx.has('MODULE.bazel') || ctx.has('WORKSPACE') || ctx.has('WORKSPACE.bazel'), hint: 'install bazelisk: https://github.com/bazelbuild/bazelisk' },
  { bin: 'shards', name: 'Crystal shards', when: (ctx) => ctx.has('shard.yml'), hint: 'https://crystal-lang.org/install/' },
  { bin: 'nimble', name: 'Nimble', when: (ctx) => ctx.find(/\.nimble$/, 0).length > 0, hint: 'https://nim-lang.org/install.html' },
  { bin: 'carthage', name: 'Carthage', when: (ctx) => ctx.has('Cartfile'), args: ['version'], hint: 'brew install carthage' },
  { bin: 'cpanm', when: (ctx) => ctx.has('cpanfile'), hint: 'https://metacpan.org/pod/App::cpanminus' },
  { bin: 'luarocks', name: 'LuaRocks', when: (ctx) => ctx.find(/\.rockspec$/, 0).length > 0, hint: 'https://luarocks.org' },
  { bin: 'helm', name: 'Helm', when: (ctx) => ctx.find((b) => b === 'Chart.yaml', 3).length > 0, args: ['version', '--short'], hint: 'https://helm.sh/docs/intro/install/' },
  { bin: 'tofu', name: 'OpenTofu', when: (ctx) => ctx.find(/\.tofu$/, 2).length > 0, args: ['version'], hint: 'https://opentofu.org/docs/intro/install/' },
  { bin: 'ansible-galaxy', name: 'Ansible', when: (ctx) => ctx.find((b) => b === 'ansible.cfg', 1).length > 0, hint: 'pipx install ansible' },
  { bin: 'supabase', name: 'Supabase CLI', when: (ctx) => ctx.has('supabase/config.toml'), hint: 'https://supabase.com/docs/guides/cli' },
];

function checkTools(ctx) {
  const checks = [];
  for (const t of TOOLS) {
    if (!t.when(ctx)) continue;
    const p = ctx.tool(t.bin, t.args || ['--version']);
    const name = t.name || t.bin;
    if (p.ok && p.found) {
      checks.push(ok('Tools', `${name}${p.version ? ` ${p.version}` : ''}`));
      continue;
    }
    const fix = t.fix ? t.fix(ctx) : { label: `install ${name}: ${t.hint || `see the ${name} website`}`, manual: true };
    checks.push({ category: 'Tools', title: `${name} is not installed`, status: 'fail', detail: 'this project uses it', commands: [fix] });
  }

  // The packageManager field pins an exact version (corepack enforces it).
  const pm = packageManagerField(ctx);
  if (pm && pm.name !== 'npm') {
    const p = ctx.tool(pm.name, ['--version']);
    if (p.ok && p.found && p.version) {
      const want = parseVersion(pm.version);
      const have = parseVersion(p.version);
      if (want && have && want[0] !== have[0]) {
        const i = checks.findIndex((c) => c.title.startsWith(`${pm.name} `));
        const check = { category: 'Tools', title: `${pm.name} ${p.version}`, status: 'warn', detail: `package.json asks for ${pm.name}@${pm.version}`, commands: [viaCorepack(ctx, pm.name)] };
        if (i >= 0) checks[i] = check;
        else checks.push(check);
      }
    }
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Dependencies: installed, and installed from the current lockfile?
// ---------------------------------------------------------------------------

const NODE_LOCKS = [
  ['pnpm-lock.yaml', 'pnpm', 'node_modules/.modules.yaml'],
  ['bun.lock', 'bun', null],
  ['bun.lockb', 'bun', null],
  ['yarn.lock', 'yarn', null],
  ['package-lock.json', 'npm', 'node_modules/.package-lock.json'],
  ['npm-shrinkwrap.json', 'npm', 'node_modules/.package-lock.json'],
];

const SEMVERISH = /^\s*([~^<>=]|\d|[xX*]$)/;

function nodeInstallRoots(ctx) {
  const roots = [];
  const seen = new Set();
  for (const f of ctx.find((b) => NODE_LOCKS.some(([l]) => l === b), 3)) {
    const dir = dirOf(f);
    if (seen.has(dir)) continue;
    const [lock, pm, marker] = NODE_LOCKS.find(([l]) => ctx.has(joinPath(dir, l)));
    seen.add(dir);
    roots.push({ dir, lock: joinPath(dir, lock), pm, marker: marker && joinPath(dir, marker) });
  }
  if (!roots.length && ctx.has('package.json')) {
    const pkg = safeJson(ctx.read('package.json')) || {};
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    if (deps.length) roots.push({ dir: '.', lock: null, pm: (packageManagerField(ctx) || {}).name || 'npm', marker: null });
  }
  return roots;
}

function checkNodeDeps(ctx, root) {
  const where = root.dir === '.' ? '' : ` in ${root.dir}/`;
  const install = { run: `${root.pm} install`, cwd: root.dir };
  const yarnPnp = root.pm === 'yarn' && (ctx.exists(joinPath(root.dir, '.pnp.cjs')) || /nodeLinker:\s*["']?pnp/.test(ctx.read(joinPath(root.dir, '.yarnrc.yml')) || ''));
  const nm = joinPath(root.dir, 'node_modules');
  if (yarnPnp) {
    if (!ctx.exists(joinPath(root.dir, '.pnp.cjs'))) return { category: 'Dependencies', title: `JavaScript packages${where}`, status: 'fail', detail: 'not installed yet', commands: [install] };
    return ok('Dependencies', `JavaScript packages${where}`, 'installed (Plug\u2019n\u2019Play)');
  }
  if (!ctx.exists(nm)) return { category: 'Dependencies', title: `JavaScript packages${where}`, status: 'fail', detail: 'not installed yet (no node_modules)', commands: [install] };

  // Every direct dependency present, at a version its range accepts?
  const pkg = safeJson(ctx.read(joinPath(root.dir, 'package.json'))) || {};
  const wanted = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const missing = [];
  const wrong = [];
  for (const [name, range] of Object.entries(wanted)) {
    const installed = safeJson(ctx.read(joinPath(nm, `${name}/package.json`)));
    if (!installed) {
      if (!/^(workspace:|link:|file:|portal:)/.test(range)) missing.push(name);
      continue;
    }
    if (typeof range === 'string' && SEMVERISH.test(range) && installed.version && satisfies(installed.version, range) === false) {
      wrong.push(`${name} ${installed.version} (wants ${range})`);
    }
  }
  if (missing.length || wrong.length) {
    return {
      category: 'Dependencies',
      title: `JavaScript packages${where}`,
      status: 'fail',
      detail: [missing.length && `${plural(missing.length, 'package')} missing`, wrong.length && `${wrong.length} at the wrong version`].filter(Boolean).join(', '),
      items: [...missing.map((n) => ({ kind: 'remove', text: n, note: 'not installed' })), ...wrong.map((t) => ({ kind: 'warn', text: t, warn: true }))],
      commands: [install],
    };
  }

  // Did the lockfile change after the last install? (A pull rewrites it, an install rewrites the marker.)
  const lockTime = root.lock && ctx.mtime(root.lock);
  const markerTime = root.marker ? ctx.mtime(root.marker) : ctx.mtime(nm);
  if (lockTime && markerTime && lockTime - markerTime > 2000) {
    return { category: 'Dependencies', title: `JavaScript packages${where}`, status: 'warn', detail: `${baseOf(root.lock)} changed ${relativeTime(new Date(markerTime), new Date(lockTime))} after your last install`, commands: [install] };
  }
  return ok('Dependencies', `JavaScript packages${where}`, `${plural(Object.keys(wanted).length, 'direct dependency', 'direct dependencies')} installed`);
}

const VENV_DIRS = ['.venv', 'venv', 'env', '.env'];

function checkPython(ctx) {
  const uses = ['pyproject.toml', 'requirements.txt', 'Pipfile', 'setup.py'].filter((f) => ctx.has(f));
  if (!uses.length) return [];
  const active = ctx.env.VIRTUAL_ENV || ctx.env.CONDA_PREFIX;
  const venv = VENV_DIRS.find((d) => ctx.exists(`${d}/pyvenv.cfg`));
  const how = ctx.has('uv.lock')
    ? { run: 'uv sync' }
    : ctx.has('poetry.lock')
      ? { run: 'poetry install' }
      : ctx.has('pdm.lock')
        ? { run: 'pdm install' }
        : ctx.has('Pipfile')
          ? { run: 'pipenv install --dev' }
          : ctx.has('requirements.txt')
            ? { run: `python3 -m venv .venv && ${IS_WINDOWS ? '.venv\\Scripts\\pip' : '.venv/bin/pip'} install -r requirements.txt` }
            : { run: `python3 -m venv .venv && ${IS_WINDOWS ? '.venv\\Scripts\\pip' : '.venv/bin/pip'} install -e .` };
  // Poetry and Pipenv keep environments outside the project by default, so only nudge.
  if (venv || active) return [ok('Dependencies', 'Python environment', active ? `active: ${path.basename(active)}` : `${venv}/`)];
  const managed = ctx.has('poetry.lock') || ctx.has('Pipfile');
  return [{ category: 'Dependencies', title: 'Python environment', status: managed ? 'info' : 'warn', detail: managed ? 'none in the project folder (fine if your tool keeps it elsewhere)' : 'no virtual environment found', commands: managed ? [] : [how] }];
}

function checkOtherDeps(ctx) {
  const checks = [];
  if (ctx.has('Gemfile') && ctx.found('bundle')) {
    const p = ctx.tool('bundle', ['check'], { timeout: 20000 });
    checks.push(p.ok ? ok('Dependencies', 'Ruby gems', 'installed') : { category: 'Dependencies', title: 'Ruby gems', status: 'fail', detail: 'bundle check says some are missing', commands: [{ run: 'bundle install' }] });
  }
  if (ctx.has('composer.lock')) {
    const marker = ctx.mtime('vendor/composer/installed.json');
    const lock = ctx.mtime('composer.lock');
    if (!marker) checks.push({ category: 'Dependencies', title: 'PHP packages', status: 'fail', detail: 'not installed yet (no vendor/)', commands: [{ run: 'composer install' }] });
    else if (lock - marker > 2000) checks.push({ category: 'Dependencies', title: 'PHP packages', status: 'warn', detail: 'composer.lock changed after your last install', commands: [{ run: 'composer install' }] });
    else checks.push(ok('Dependencies', 'PHP packages', 'installed'));
  }
  if (ctx.has('mix.lock')) {
    checks.push(ctx.exists('deps') ? ok('Dependencies', 'Elixir deps', 'installed') : { category: 'Dependencies', title: 'Elixir deps', status: 'fail', detail: 'not fetched yet', commands: [{ run: 'mix deps.get' }] });
  }
  if (ctx.has('pubspec.yaml')) {
    const flutter = /^\s*flutter:/m.test(ctx.read('pubspec.yaml') || '');
    const cfg = ctx.mtime('.dart_tool/package_config.json');
    const lock = ctx.mtime('pubspec.lock');
    const fix = { run: flutter ? 'flutter pub get' : 'dart pub get' };
    if (!cfg) checks.push({ category: 'Dependencies', title: 'Dart packages', status: 'fail', detail: 'not fetched yet', commands: [fix] });
    else if (lock && lock - cfg > 2000) checks.push({ category: 'Dependencies', title: 'Dart packages', status: 'warn', detail: 'pubspec.lock changed after your last pub get', commands: [fix] });
    else checks.push(ok('Dependencies', 'Dart packages', 'installed'));
  }
  for (const podfileLock of ctx.find((b) => b === 'Podfile.lock', 2)) {
    const dir = dirOf(podfileLock);
    const manifest = ctx.read(joinPath(dir, 'Pods/Manifest.lock'));
    const title = `CocoaPods${dir === '.' ? '' : ` in ${dir}/`}`;
    // The same comparison Xcode's "[CP] Check Pods Manifest.lock" build phase makes.
    if (manifest == null) checks.push({ category: 'Dependencies', title, status: 'fail', detail: 'pods not installed yet', commands: [{ run: 'pod install', cwd: dir }] });
    else if (manifest !== ctx.read(podfileLock)) checks.push({ category: 'Dependencies', title, status: 'fail', detail: 'Podfile.lock and Pods/ are out of sync', commands: [{ run: 'pod install', cwd: dir }] });
    else checks.push(ok('Dependencies', title, 'in sync'));
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Environment files
// ---------------------------------------------------------------------------

function checkEnv(ctx) {
  const checks = [];
  for (const tpl of ctx.find((b) => TEMPLATE_RE.test(b), 3)) {
    const keys = parseDotenv(ctx.read(tpl)) || new Map();
    if (!keys.size) continue;
    const localFile = localEnvFor(tpl);
    const localText = ctx.read(localFile);
    const title = localFile;
    if (localText == null) {
      checks.push({
        category: 'Environment',
        title,
        status: 'fail',
        detail: `missing: copy it from ${baseOf(tpl)}, then fill in real values`,
        commands: [{ run: `${IS_WINDOWS ? 'copy' : 'cp'} ${baseOf(tpl)} ${baseOf(localFile)}`, cwd: dirOf(tpl) }],
      });
      continue;
    }
    const local = parseDotenv(localText);
    const missing = [...keys].filter(([k]) => !local.has(k) && !(k in ctx.env));
    const empty = [...keys.keys()].filter((k) => local.has(k) && local.get(k) === '' && !(k in ctx.env) && keys.get(k) !== '');
    if (missing.length) {
      checks.push({
        category: 'Environment',
        title,
        status: 'fail',
        detail: `${plural(missing.length, 'key')} from ${baseOf(tpl)} not set`,
        items: missing.map(([k]) => ({ kind: 'remove', text: k, note: 'missing' })),
        commands: [{ label: `append ${plural(missing.length, 'missing key')} to ${localFile} (with example values)`, action: () => appendToEnv(ctx.root, localFile, missing), why: 'then fill in real values' }],
      });
    } else if (empty.length) {
      checks.push({ category: 'Environment', title, status: 'warn', detail: `${plural(empty.length, 'key')} left empty`, items: empty.map((k) => ({ kind: 'warn', text: k, note: 'empty' })) });
    } else {
      checks.push(ok('Environment', title, `all ${plural(keys.size, 'key')} from ${baseOf(tpl)} set`));
    }
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Repository: submodules, LFS, git hooks, how far behind you are
// ---------------------------------------------------------------------------

function hooksDir(ctx) {
  const custom = (ctx.repo.run(['config', '--get', 'core.hooksPath'], { allowFail: true }) || '').trim();
  return { custom, dir: custom ? path.resolve(ctx.root, custom) : ctx.repo.gitPath('hooks') };
}

function hookMentions(ctx, word) {
  const { dir } = hooksDir(ctx);
  for (const h of ['pre-commit', 'commit-msg', 'pre-push']) {
    try {
      if (fs.readFileSync(path.join(dir, h), 'utf8').includes(word)) return true;
    } catch {
      // not there
    }
  }
  return false;
}

function checkRepository(ctx) {
  const checks = [];
  const { repo } = ctx;

  if (ctx.has('.gitmodules')) {
    const status = repo.run(['submodule', 'status', '--recursive'], { allowFail: true }) || '';
    const lines = status.split('\n').filter(Boolean);
    const uninit = lines.filter((l) => l.startsWith('-')).map((l) => l.trim().split(/\s+/)[1]);
    const moved = lines.filter((l) => l.startsWith('+')).map((l) => l.trim().split(/\s+/)[1]);
    if (uninit.length || moved.length) {
      checks.push({
        category: 'Repository',
        title: 'git submodules',
        status: 'fail',
        detail: [uninit.length && `${uninit.length} not checked out`, moved.length && `${moved.length} at the wrong commit`].filter(Boolean).join(', '),
        items: [...uninit.map((s) => ({ kind: 'remove', text: s, note: 'not checked out' })), ...moved.map((s) => ({ kind: 'warn', text: s, note: 'wrong commit' }))],
        commands: [{ run: 'git submodule sync --recursive && git submodule update --init --recursive' }],
      });
    } else checks.push(ok('Repository', 'git submodules', `${plural(lines.length, 'submodule')} up to date`));
  }

  const attrs = ctx.find((b) => b === '.gitattributes', 3).map((f) => ctx.read(f) || '').join('\n');
  if (/filter=lfs/.test(attrs)) {
    const lfs = ctx.tool('git', ['lfs', 'version']);
    if (!lfs.ok) {
      checks.push({ category: 'Repository', title: 'Git LFS is not installed', status: 'fail', detail: 'large files in this repository are only placeholders without it', commands: [{ label: 'install Git LFS: https://git-lfs.com', manual: true }] });
    } else {
      const list = repo.run(['lfs', 'ls-files'], { allowFail: true }) || '';
      const pending = list.split('\n').filter((l) => / - /.test(l)).map((l) => l.split(' - ')[1]);
      if (pending.length) checks.push({ category: 'Repository', title: 'Git LFS files', status: 'fail', detail: `${plural(pending.length, 'file')} not downloaded`, items: pending.map((f) => ({ kind: 'remove', text: f })), commands: [{ run: 'git lfs install && git lfs pull' }] });
      else checks.push(ok('Repository', 'Git LFS files', 'downloaded'));
    }
  }

  // Git hook managers: configured in the repository, but not wired into this clone.
  if (ctx.files.some((f) => f.startsWith('.husky/'))) {
    const { custom } = hooksDir(ctx);
    if (/\.husky/.test(custom)) checks.push(ok('Repository', 'husky git hooks', 'installed'));
    else checks.push({ category: 'Repository', title: 'husky git hooks', status: 'warn', detail: 'configured but not active in this clone', commands: [ctx.exists('node_modules/husky') ? { run: 'npx husky' } : { run: `${(nodeInstallRoots(ctx)[0] || { pm: 'npm' }).pm} install`, why: 'installs husky, which turns the hooks on' }] });
  }
  const lefthook = ctx.find((b) => /^\.?lefthook\.(ya?ml|json|toml)$/.test(b), 0)[0];
  if (lefthook) {
    if (hookMentions(ctx, 'lefthook')) checks.push(ok('Repository', 'lefthook git hooks', 'installed'));
    else checks.push({ category: 'Repository', title: 'lefthook git hooks', status: 'warn', detail: 'configured but not active in this clone', commands: [{ run: ctx.found('lefthook', ['version']) ? 'lefthook install' : 'npx lefthook install' }] });
  }
  if (ctx.has('.pre-commit-config.yaml') || ctx.has('.pre-commit-config.yml')) {
    if (hookMentions(ctx, 'pre-commit')) checks.push(ok('Repository', 'pre-commit git hooks', 'installed'));
    else checks.push({ category: 'Repository', title: 'pre-commit git hooks', status: 'warn', detail: 'configured but not active in this clone', commands: [{ run: 'pre-commit install' }] });
  }

  // How far behind the upstream branch are you (as of your last fetch)?
  const upstream = (repo.run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { allowFail: true }) || '').trim();
  if (upstream) {
    const counts = (repo.run(['rev-list', '--left-right', '--count', `HEAD...${upstream}`], { allowFail: true }) || '').trim().split(/\s+/).map(Number);
    const behind = counts[1] || 0;
    let fetched = null;
    try {
      fetched = fs.statSync(repo.gitPath('FETCH_HEAD')).mtime;
    } catch {
      // never fetched
    }
    const age = fetched ? `last fetched ${relativeTime(fetched)} ago` : undefined;
    if (behind) checks.push({ category: 'Repository', title: `${plural(behind, 'commit')} behind ${upstream}`, status: 'info', detail: age, commands: [{ run: 'git pull && catchup', manual: true }] });
    else checks.push(ok('Repository', `up to date with ${upstream}`, age));
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Services: docker, compose services and ports
// ---------------------------------------------------------------------------

const COMPOSE_RE = /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
const DEFAULT_COMPOSE = new Set(['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']);

function composeFiles(ctx) {
  return ctx.find((b) => DEFAULT_COMPOSE.has(b), 1);
}

function composePorts(text) {
  const ports = new Set();
  for (const m of (text || '').matchAll(/^\s*-\s*["']?(?:\$\{[^}]*\}:|[\d.]+:)?(\d{2,5})(?:-\d+)?:\d+/gm)) ports.add(Number(m[1]));
  for (const m of (text || '').matchAll(/^\s*published:\s*["']?(\d{2,5})/gm)) ports.add(Number(m[1]));
  return ports;
}

async function checkServices(ctx) {
  const checks = [];
  const composes = composeFiles(ctx);
  const expected = new Set();
  let running = false;

  if (composes.length && ctx.found('docker')) {
    const info = ctx.tool('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 6000 });
    if (!info.ok) {
      checks.push({ category: 'Services', title: 'Docker is not running', status: 'fail', detail: 'start Docker Desktop (or the docker daemon)', commands: [{ label: 'start Docker', manual: true }] });
    } else {
      for (const file of composes) {
        const services = Object.keys(parseComposeServices(ctx.read(file)) || {});
        if (!services.length) continue;
        const args = ['compose', '-f', file, 'ps', '--services', '--status', 'running'];
        const ps = ctx.tool('docker', args, { timeout: 10000 });
        const up = new Set(ps.ok ? ps.out.split('\n').map((s) => s.trim()).filter(Boolean) : []);
        const down = services.filter((s) => !up.has(s));
        const where = dirOf(file);
        const run = { run: DEFAULT_COMPOSE.has(baseOf(file)) ? 'docker compose up -d' : `docker compose -f ${baseOf(file)} up -d`, cwd: where };
        if (!down.length) {
          running = true;
          for (const p of composePorts(ctx.read(file))) expected.add(p);
          checks.push(ok('Services', `compose services (${file})`, `${plural(services.length, 'service')} running`));
        } else {
          if (up.size) running = true;
          checks.push({ category: 'Services', title: `compose services (${file})`, status: 'warn', detail: `${down.length} of ${services.length} not running`, items: down.map((s) => ({ kind: 'remove', text: s, note: 'stopped' })), commands: [run] });
        }
      }
    }
  }

  // Ports the project wants that something else already holds.
  const wanted = new Map();
  for (const file of composes) for (const p of composePorts(ctx.read(file))) if (!expected.has(p)) wanted.set(p, file);
  for (const tpl of ['.env', ...ctx.find((b) => TEMPLATE_RE.test(b), 0)]) {
    const vars = parseDotenv(ctx.read(tpl));
    if (!vars) continue;
    for (const [k, v] of vars) if (/(^|_)PORT$/.test(k) && /^\d{2,5}$/.test(v) && !wanted.has(Number(v)) && !expected.has(Number(v))) wanted.set(Number(v), `${k} in ${tpl}`);
    break;
  }
  const busy = [];
  await Promise.all(
    [...wanted].map(async ([port, why]) => {
      if (await ctx.portInUse(port)) busy.push({ port, why });
    }),
  );
  busy.sort((a, b) => a.port - b.port);
  if (busy.length) {
    checks.push({
      category: 'Services',
      title: `${plural(busy.length, 'port')} already in use`,
      status: 'warn',
      detail: running ? 'something else may be holding them' : 'the project will try to use them',
      items: busy.map((b) => ({ kind: 'warn', text: `port ${b.port}`, note: b.why })),
      commands: [{ run: IS_WINDOWS ? `netstat -ano | findstr :${busy[0].port}` : `lsof -nP -iTCP:${busy[0].port} -sTCP:LISTEN`, manual: true, why: 'see what holds it' }],
    });
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Project rules: checks a team adds in .catchuprc.json
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Editor and per-machine extras: recommended extensions, direnv, test browsers
// ---------------------------------------------------------------------------

function playwrightBrowsersDir(env) {
  if (env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== '0') return env.PLAYWRIGHT_BROWSERS_PATH;
  const home = env.HOME || env.USERPROFILE || '';
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  if (IS_WINDOWS) return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'ms-playwright');
}

function checkExtras(ctx) {
  const checks = [];

  // VS Code: are the recommended extensions installed?
  const rec = parseJsonc(ctx.read('.vscode/extensions.json'));
  const wanted = rec && Array.isArray(rec.recommendations) ? rec.recommendations.map((x) => String(x).toLowerCase()) : [];
  if (wanted.length && ctx.found('code')) {
    const list = ctx.tool('code', ['--list-extensions']);
    if (list.ok) {
      const have = new Set(list.out.split('\n').map((l) => l.trim().toLowerCase()).filter(Boolean));
      const missing = wanted.filter((x) => !have.has(x));
      if (missing.length) checks.push({ category: 'Editor', title: 'recommended VS Code extensions', status: 'warn', detail: `${missing.length} of ${wanted.length} not installed`, items: missing.map((m) => ({ kind: 'remove', text: m })), commands: [{ run: `code ${missing.map((m) => `--install-extension ${m}`).join(' ')}` }] });
      else checks.push(ok('Editor', 'recommended VS Code extensions', `all ${wanted.length} installed`));
    }
  }

  // direnv: a project .envrc does nothing until it is allowed.
  if (ctx.has('.envrc') && ctx.found('direnv', ['version'])) {
    const st = ctx.tool('direnv', ['status']);
    const m = st.ok && st.out.match(/Found RC allowed (\S+)/);
    if (m) {
      const allowed = m[1] === 'true' || m[1] === '0';
      checks.push(allowed ? ok('Environment', 'direnv (.envrc)', 'allowed') : { category: 'Environment', title: 'direnv (.envrc)', status: 'warn', detail: 'not allowed yet, so it does nothing: read it, then allow it', commands: [{ run: 'direnv allow', manual: true }] });
    }
  }

  // Playwright: installed as a dependency, but are its browsers on this machine?
  const pkg = safeJson(ctx.read('package.json')) || {};
  const pw = ['@playwright/test', 'playwright'].find((n) => (pkg.devDependencies || {})[n] || (pkg.dependencies || {})[n]);
  if (pw && ctx.exists(`node_modules/${pw}`)) {
    const dir = playwrightBrowsersDir(ctx.env);
    let entries = [];
    try {
      entries = fs.readdirSync(dir).filter((e) => /^(chromium|firefox|webkit)/.test(e));
    } catch {
      entries = [];
    }
    checks.push(entries.length ? ok('Dependencies', 'Playwright browsers', `${plural(entries.length, 'browser build')} installed`) : { category: 'Dependencies', title: 'Playwright browsers', status: 'warn', detail: 'not downloaded on this machine, so end-to-end tests cannot run', commands: [{ run: 'npx playwright install' }] });
  }
  return checks;
}

function checkCustom(ctx) {
  const rules = Array.isArray(ctx.config.doctor) ? ctx.config.doctor : [];
  return rules.map((rule, i) => {
    const title = rule.name || rule.check || `rule ${i + 1}`;
    if (!rule.check) return { category: 'Project rules', title, status: 'warn', detail: 'this rule has no "check" command' };
    const res = spawnSync(rule.check, { cwd: ctx.root, shell: true, encoding: 'utf8', timeout: (rule.timeout || 15) * 1000, windowsHide: true });
    if (res.status === 0) return ok('Project rules', title);
    const commands = rule.fix ? [{ run: rule.fix, manual: !!rule.manual }] : rule.hint ? [{ label: rule.hint, manual: true }] : [];
    const out = `${res.stdout || ''}${res.stderr || ''}`.trim().split('\n').pop();
    return { category: 'Project rules', title, status: rule.level === 'warn' ? 'warn' : 'fail', detail: rule.message || out || (res.error ? res.error.message : `exit ${res.status}`), commands };
  });
}

// ---------------------------------------------------------------------------

export async function runDoctor(repo, { config = {}, options = {} } = {}) {
  const ctx = makeContext(repo, { config, options });
  const disabled = new Set((config.doctorDisable || []).map(String));
  const sections = [
    ['runtime', () => checkRuntimes(ctx)],
    ['tools', () => checkTools(ctx)],
    ['dependencies', () => [...nodeInstallRoots(ctx).map((r) => checkNodeDeps(ctx, r)), ...checkPython(ctx), ...checkOtherDeps(ctx)]],
    ['environment', () => checkEnv(ctx)],
    ['repository', () => checkRepository(ctx)],
    ['services', () => checkServices(ctx)],
    ['extras', () => checkExtras(ctx)],
    ['custom', () => checkCustom(ctx)],
  ];
  const checks = [];
  const errors = [];
  for (const [id, run] of sections) {
    if (disabled.has(id)) continue;
    try {
      checks.push(...(await run()));
    } catch (err) {
      errors.push({ detector: id, message: err.message });
    }
  }
  const rank = (c) => DOCTOR_ORDER.indexOf(c.category);
  checks.sort((a, b) => rank(a) - rank(b));

  const seen = new Set();
  const commands = [];
  for (const c of checks) {
    if (c.status === 'ok') continue;
    for (const cmd of c.commands || []) {
      const key = cmd.run ? `${cmd.cwd || '.'}::${cmd.run}` : `label::${cmd.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      commands.push(cmd);
    }
  }
  const count = (s) => checks.filter((c) => c.status === s).length;
  const branch = (repo.run(['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }) || '').trim() || null;
  return {
    kind: 'doctor',
    root: ctx.root,
    branch,
    checks,
    commands,
    counts: { ok: count('ok'), fail: count('fail'), warn: count('warn'), info: count('info') },
    errors,
  };
}
