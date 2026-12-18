import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repo, GitError } from './git.js';
import { resolveRange, saveLastSeen } from './range.js';
import { analyze } from './analyze.js';
import { renderTerminal, renderMarkdown, renderJson, makeColors, colorEnabled } from './render.js';
import { runFixes } from './fix.js';
import { installHooks, uninstallHooks } from './hooks.js';
import { loadConfig } from './config.js';
import { buildDemoRepo } from './demo.js';

const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));

const HELP = `
catchup — what changed while you were away, and what you need to run.

Usage
  catchup [range] [options]
  catchup hook install | uninstall
  catchup demo

Ranges
  (none)              since you last ran catchup here (or since HEAD last moved)
  <rev>               from <rev> to HEAD, e.g. catchup main@{1}
  <a>..<b>            from a to b
  <a>...<b>           what b adds on top of a (great for pull requests)

Options
  -s, --since <when>  compare with where HEAD was at a date, e.g. --since "2 weeks ago"
  -f, --fix           run the suggested steps (asks first)
  -y, --yes           with --fix, don't ask
      --dry-run       with --fix, only show what would run
      --json          machine-readable output
      --markdown      markdown output, for PR comments and CI summaries
  -a, --all           show every item instead of the first few
  -q, --quiet         print nothing when there is nothing to do
      --exit-code     exit with 3 when there are steps to take (for CI)
      --no-save       don't remember this run as "caught up"
      --no-code-scan  skip scanning code for new environment variables
      --no-color      plain output
  -C <dir>            run as if started in <dir>
  -h, --help          show this help
  -v, --version       show the version

Examples
  git pull && catchup --fix
  catchup --since "monday"
  catchup origin/main...my-feature --markdown
  catchup hook install            # brief you automatically after every pull
`;

export function parseArgs(argv) {
  const opts = { positional: [], save: true, scanCode: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-v' || a === '--version') opts.version = true;
    else if (a === '-f' || a === '--fix') opts.fix = true;
    else if (a === '-y' || a === '--yes') opts.yes = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--json') opts.format = 'json';
    else if (a === '--markdown' || a === '--md') opts.format = 'markdown';
    else if (a === '-a' || a === '--all') opts.all = true;
    else if (a === '-q' || a === '--quiet') opts.quiet = true;
    else if (a === '--exit-code') opts.exitCode = true;
    else if (a === '--no-save') opts.save = false;
    else if (a === '--no-code-scan') opts.scanCode = false;
    else if (a === '--no-color') opts.color = false;
    else if (a === '--color') opts.color = true;
    else if (a === '-s' || a === '--since') opts.since = next();
    else if (a.startsWith('--since=')) opts.since = a.slice(8);
    else if (a === '-C') opts.cwd = next();
    else if (a.startsWith('--hook=')) opts.hook = a.slice(7);
    else if (a.startsWith('-') && !opts.hook) throw new Error(`Unknown option: ${a}`);
    else opts.positional.push(a);
  }
  return opts;
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`catchup: ${err.message}\nTry catchup --help\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (opts.version) {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }

  // Git hands hook output to the terminal through stderr, so look there when running as a hook.
  const colors = makeColors(colorEnabled(opts.hook ? process.stderr : process.stdout, opts));
  const errColors = makeColors(colorEnabled(process.stderr, opts));
  const [cmd, sub] = opts.positional;

  try {
    if (cmd === 'demo' && !opts.hook) {
      const { dir, start } = buildDemoRepo();
      const repo = new Repo(dir);
      const range = { from: start, to: repo.resolve('HEAD'), label: 'demo: a week of teammates\u2019 changes' };
      const report = analyze(repo, range, { options: { scanCode: true } });
      process.stdout.write(`${renderTerminal(report, { colors, all: opts.all })}\n`);
      process.stdout.write(colors.dim(` This was a throwaway demo repository in ${dir}\n Try it on your own project:  cd your-project && catchup --since "1 week ago"\n\n`));
      return 0;
    }

    const repo = new Repo(opts.cwd ? path.resolve(opts.cwd) : process.cwd());
    repo.root; // fail early outside a repository

    if (cmd === 'hook' && !opts.hook) {
      if (sub === 'install') {
        const { dir } = installHooks(repo);
        process.stdout.write(` ${colors.green('✔')} catchup will now brief you after every pull, rebase and branch switch.\n   ${colors.dim(`hooks written to ${dir}`)}\n`);
        return 0;
      }
      if (sub === 'uninstall') {
        const { removed } = uninstallHooks(repo);
        process.stdout.write(` ${colors.green('✔')} ${removed.length ? 'Removed catchup from your git hooks.' : 'catchup was not installed in this repository.'}\n`);
        return 0;
      }
      process.stderr.write('Usage: catchup hook install | uninstall\n');
      return 2;
    }

    const hookArgs = opts.hook ? opts.positional : [];
    const range = resolveRange(repo, { range: opts.hook ? null : cmd, since: opts.since, hook: opts.hook, hookArgs });
    if (!range) return 0;

    const config = loadConfig(repo);
    const report = analyze(repo, range, { config, options: { scanCode: opts.scanCode, local: opts.format !== 'markdown' } });

    if (opts.format === 'json') process.stdout.write(`${renderJson(report)}\n`);
    else if (opts.format === 'markdown') process.stdout.write(`${renderMarkdown(report, { all: opts.all })}\n`);
    else if (!(opts.quiet || opts.hook) || report.findings.some((f) => f.level !== 'info')) {
      process.stdout.write(`${renderTerminal(report, { colors, all: opts.all, compact: !!opts.hook })}\n`);
    }

    // Remember where we caught up to, for the next plain `catchup`.
    if (range.auto && opts.save) saveLastSeen(repo, range.to);

    if (opts.fix && !opts.hook) {
      const failed = await runFixes(report, { root: repo.root, yes: opts.yes, dryRun: opts.dryRun, colors: errColors });
      if (failed) return 1;
    }
    if (opts.exitCode && report.commands.length) return 3;
    return 0;
  } catch (err) {
    if (opts.hook) return 0; // never break someone's pull
    if (err instanceof GitError || err.code === 'ENOENT') {
      process.stderr.write(`catchup: ${err.message}\n`);
      return 2;
    }
    throw err;
  }
}
