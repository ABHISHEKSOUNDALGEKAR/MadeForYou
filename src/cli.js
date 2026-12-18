import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repo, GitError } from './git.js';
import { resolveRange, saveLastSeen, readLastSeen } from './range.js';
import { analyze } from './analyze.js';
import { renderTerminal, renderMarkdown, renderJson, renderDoctor, renderDoctorMarkdown, renderDoctorJson, renderDigest, renderDigestMarkdown, makeColors, colorEnabled } from './render.js';
import { runDoctor } from './doctor.js';
import { buildDigest } from './digest.js';
import { runFixes } from './fix.js';
import { installHooks, uninstallHooks } from './hooks.js';
import { loadConfig } from './config.js';
import { buildDemoRepo } from './demo.js';
import { previewIncoming } from './incoming.js';
import { detectWorkspaces, affectedWorkspaces, DEFAULT_GLOBAL } from './workspaces.js';
import { renderAffected, renderAffectedMarkdown } from './render.js';
import { initProject } from './init.js';
import { completionScript } from './completion.js';
import { loadPlugins } from './plugins.js';

const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));

const HELP = `
catchup — what changed while you were away, and what you need to run.

Usage
  catchup [range] [options]      what changed, and what to run about it
  catchup incoming [upstream]    preview a pull before you pull, with likely conflicts
  catchup doctor [--fix]         does this machine have what the project needs?
  catchup setup                  fresh clone? check everything and fix what it can
  catchup digest [range]         the story of what happened while you were away
  catchup affected [range]       which monorepo workspaces a change touches (and their dependents)
  catchup init [--hooks] [--ci]  add a config file, git hooks and a pull request workflow
  catchup hook install | uninstall
  catchup completion bash | zsh | fish
  catchup demo [digest | doctor]

Ranges
  (none)              since you last ran catchup here (or since HEAD last moved)
  <rev>               from <rev> to HEAD, e.g. catchup main@{1}
  <a>..<b>            from a to b
  <a>...<b>           what b adds on top of a (great for pull requests)

Options
  -s, --since <when>  compare with where HEAD was at a date: "2 weeks ago", "monday", 2w, 3d
  -f, --fix           run the suggested steps (asks first)
  -y, --yes           with --fix, don't ask
      --dry-run       with --fix, only show what would run
      --json          machine-readable output
      --markdown      markdown output, for PR comments and CI summaries
  -a, --all           show every item instead of the first few
  -q, --quiet         print nothing when there is nothing to do (doctor: hide passing checks)
      --scope <ws>    only brief on these workspaces or folders (repeat, or comma-separate)
      --exit-code     exit with 3 when there are steps to take (incoming: when commits are waiting)
      --no-save       don't remember this run as "caught up"
      --no-code-scan  skip scanning code for new environment variables
      --no-fetch      incoming: use what was last fetched instead of fetching
      --names         affected: print workspace names, one per line
      --paths         affected: print workspace folders, one per line
      --force         init: overwrite existing files
      --no-color      plain output
  -C <dir>            run as if started in <dir>
  -h, --help          show this help
  -v, --version       show the version

Examples
  git pull && catchup --fix
  catchup incoming                # what will git pull bring, and will it conflict?
  catchup doctor && npm run dev
  catchup digest 2w               # back from two weeks off
  catchup --scope apps/web        # monorepo: just the part you work on
  catchup affected --names | xargs -I{} pnpm --filter {} test
  catchup origin/main...my-feature --markdown
  catchup init --hooks --ci       # set a repository up in one go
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
    else if (a === '--scope') (opts.scope = opts.scope || []).push(next());
    else if (a.startsWith('--scope=')) (opts.scope = opts.scope || []).push(a.slice(8));
    else if (a === '--no-fetch') opts.fetch = false;
    else if (a === '--names') opts.list = 'names';
    else if (a === '--paths') opts.list = 'paths';
    else if (a === '--force') opts.force = true;
    else if (a === '--hooks') opts.hooks = true;
    else if (a === '--ci') opts.ci = true;
    else if (a === '--no-yours') opts.yours = false;
    else if (a.startsWith('--hook=')) opts.hook = a.slice(7);
    else if (a.startsWith('-') && !opts.hook) throw new Error(`Unknown option: ${a}`);
    else opts.positional.push(a);
  }
  return opts;
}

async function doctorCommand(repo, opts, { colors, errColors, fix }) {
  const config = loadConfig(repo);
  const report = await runDoctor(repo, { config });
  if (opts.format === 'json') {
    process.stdout.write(`${renderDoctorJson(report)}\n`);
    return report.counts.fail ? 1 : 0;
  }
  if (opts.format === 'markdown') {
    process.stdout.write(`${renderDoctorMarkdown(report)}\n`);
    return report.counts.fail ? 1 : 0;
  }
  if (!(opts.quiet && !report.counts.fail && !report.counts.warn)) {
    process.stdout.write(`${renderDoctor(report, { colors, all: opts.all, quiet: opts.quiet })}\n`);
  }
  if (!fix || (!report.counts.fail && !report.counts.warn)) return report.counts.fail ? 1 : 0;

  const failed = await runFixes(report, { root: repo.root, yes: opts.yes, dryRun: opts.dryRun, colors: errColors });
  if (opts.dryRun) return report.counts.fail ? 1 : 0;
  // Check again, so you see where you really stand.
  const after = await runDoctor(repo, { config });
  process.stdout.write(`${renderDoctor(after, { colors, all: opts.all, quiet: true })}\n`);
  return failed || after.counts.fail ? 1 : 0;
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

  if (!opts.scope && process.env.CATCHUP_SCOPE) opts.scope = [process.env.CATCHUP_SCOPE];

  // Git hands hook output to the terminal through stderr, so look there when running as a hook.
  const colors = makeColors(colorEnabled(opts.hook ? process.stderr : process.stdout, opts));
  const errColors = makeColors(colorEnabled(process.stderr, opts));
  const [cmd, sub] = opts.positional;

  try {
    if (cmd === 'completion' && !opts.hook) {
      const script = completionScript(sub);
      if (!script) {
        process.stderr.write('Usage: catchup completion bash | zsh | fish\n');
        return 2;
      }
      process.stdout.write(script);
      return 0;
    }

    if (cmd === 'demo' && !opts.hook) {
      const { dir, start } = buildDemoRepo();
      const repo = new Repo(dir);
      const range = { from: start, to: repo.resolve('HEAD'), label: 'demo: a week of teammates\u2019 changes' };
      if (sub === 'doctor') {
        const report = await runDoctor(repo, { config: loadConfig(repo) });
        process.stdout.write(`${renderDoctor(report, { colors, all: opts.all })}\n`);
        process.stdout.write(colors.dim(` This was a throwaway demo repository in ${dir}\n Try it on your own project:  cd your-project && catchup doctor\n\n`));
        return 0;
      }
      const report = analyze(repo, range, { options: { scanCode: true } });
      if (sub === 'digest') process.stdout.write(`${renderDigest(buildDigest(repo, range), report, { colors, all: opts.all })}\n`);
      else process.stdout.write(`${renderTerminal(report, { colors, all: opts.all })}\n`);
      process.stdout.write(colors.dim(` This was a throwaway demo repository in ${dir}\n Try it on your own project:  cd your-project && ${sub === 'digest' ? 'catchup digest 1w' : 'catchup --since "1 week ago"'}\n\n`));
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

    if (cmd === 'init' && !opts.hook) {
      const { info, written, skipped } = initProject(repo, { force: opts.force, hooks: opts.hooks, ci: opts.ci });
      const out = ['', ` ${colors.inverse(colors.bold(' catchup init '))}`, ''];
      if (info.stacks.length) out.push(` ${colors.dim('found')}  ${info.stacks.join(', ')}`);
      if (info.migrations.length) out.push(` ${colors.dim('migrations')}  ${info.migrations.join(', ')}`);
      if (info.workspaces.length) out.push(` ${colors.dim('workspaces')}  ${info.workspaces.length} (${[...new Set(info.workspaces.map((w) => w.tool))].join(', ')})`);
      out.push('');
      for (const w of written) out.push(` ${colors.green('✔')} wrote ${w}`);
      for (const w of skipped) out.push(` ${colors.yellow('▲')} kept your existing ${w} ${colors.dim('(--force to replace it)')}`);
      out.push('', colors.dim(' Next:'));
      if (!opts.hooks) out.push(colors.dim('   catchup hook install    brief yourself after every pull'));
      if (!opts.ci) out.push(colors.dim('   catchup init --ci       comment on pull requests with the steps they will need'));
      out.push(colors.dim('   catchup doctor          check this machine against the project'), '');
      process.stdout.write(`${out.join('\n')}\n`);
      return 0;
    }

    if (cmd === 'affected' && !opts.hook) {
      const config = loadConfig(repo);
      let from;
      let to;
      let label;
      let withDirty = false;
      if (sub || opts.since) {
        const r = resolveRange(repo, { range: sub, since: opts.since });
        ({ from, to, label } = r);
      } else {
        const base = repo.defaultBranch();
        to = repo.resolve('HEAD');
        from = (base && repo.mergeBase(base, 'HEAD')) || to;
        label = base ? `your branch and uncommitted changes, compared with ${base}` : 'uncommitted changes';
        withDirty = true;
      }
      const files = new Set(from === to ? [] : repo.changes(from, to).flatMap((c) => [c.path, c.oldPath]));
      if (withDirty) for (const f of repo.dirtyFiles()) files.add(f);
      const workspaces = detectWorkspaces(repo, withDirty ? 'WORKTREE' : to);
      const result = affectedWorkspaces(workspaces, [...files], { ...(config.affected || {}), global: [...DEFAULT_GLOBAL, ...((config.affected && config.affected.global) || [])] });
      if (opts.list) {
        const lines = result.affected.map((a) => (opts.list === 'names' ? a.name : a.dir));
        if (lines.length) process.stdout.write(`${lines.join('\n')}\n`);
      } else if (opts.format === 'json') {
        process.stdout.write(`${JSON.stringify({ from: repo.short(from), to: repo.short(to), label, workspaces: result.workspaces.map((w) => ({ ...w, deps: [...w.deps] })), affected: result.affected, shared: result.shared, unowned: result.unowned }, null, 2)}\n`);
      } else if (opts.format === 'markdown') process.stdout.write(`${renderAffectedMarkdown(result, { label })}\n`);
      else process.stdout.write(`${renderAffected(result, { colors, label })}\n`);
      return opts.exitCode && result.affected.length ? 3 : 0;
    }

    if (cmd === 'incoming' && !opts.hook) {
      const config = loadConfig(repo);
      const plugins = await loadPlugins(repo.root, config);
      const report = previewIncoming(repo, { target: sub, fetch: opts.fetch !== false, config, options: { scanCode: opts.scanCode, local: opts.format !== 'markdown', scope: opts.scope, yours: opts.yours }, detectors: plugins.detectors });
      report.errors.push(...plugins.errors.map((e) => ({ detector: e.plugin, message: e.message })));
      const { behind, upstream } = report.incoming;
      if (opts.format === 'json') process.stdout.write(`${renderJson(report)}\n`);
      else if (opts.format === 'markdown') process.stdout.write(`${renderMarkdown(report, { all: opts.all, title: `catchup: incoming from ${upstream}` })}\n`);
      else if (!behind) {
        const ahead = report.incoming.ahead;
        process.stdout.write(`\n ${colors.green('✔')} Up to date with ${colors.bold(upstream)}${report.incoming.fetched ? '' : colors.dim(' (as of your last fetch)')}.${ahead ? ` You are ${ahead} commit${ahead === 1 ? '' : 's'} ahead: time to push?` : ''}\n\n`);
      } else {
        process.stdout.write(`${renderTerminal(report, { colors, all: opts.all })}\n`);
        process.stdout.write(colors.dim(` Nothing has changed on your machine yet. When you're ready:  git pull && catchup --fix\n\n`));
      }
      return opts.exitCode && behind ? 3 : 0;
    }

    if ((cmd === 'doctor' || cmd === 'setup') && !opts.hook) {
      return await doctorCommand(repo, opts, { colors, errColors, fix: opts.fix || cmd === 'setup' });
    }

    if (cmd === 'digest' && !opts.hook) {
      // Default: since you last caught up here, or the past week.
      const last = !sub && !opts.since ? readLastSeen(repo) : null;
      const range = last && last !== repo.resolve('HEAD')
        ? { from: last, to: repo.resolve('HEAD'), label: 'since you last caught up' }
        : resolveRange(repo, { range: sub, since: opts.since || (sub ? undefined : '1 week ago') });
      const config = loadConfig(repo);
      const plugins = await loadPlugins(repo.root, config);
      const report = analyze(repo, range, { config, options: { scanCode: opts.scanCode, local: opts.format !== 'markdown', scope: opts.scope, yours: opts.yours }, detectors: plugins.detectors });
      report.errors.push(...plugins.errors.map((e) => ({ detector: e.plugin, message: e.message })));
      const digest = buildDigest(repo, range);
      if (opts.format === 'json') process.stdout.write(`${JSON.stringify({ digest, report: JSON.parse(renderJson(report)) }, null, 2)}\n`);
      else if (opts.format === 'markdown') process.stdout.write(`${renderDigestMarkdown(digest, report, { all: opts.all })}\n`);
      else process.stdout.write(`${renderDigest(digest, report, { colors, all: opts.all })}\n`);
      return 0;
    }

    const hookArgs = opts.hook ? opts.positional : [];
    const range = resolveRange(repo, { range: opts.hook ? null : cmd, since: opts.since, hook: opts.hook, hookArgs });
    if (!range) return 0;

    const config = loadConfig(repo);
    const plugins = await loadPlugins(repo.root, config);
    const report = analyze(repo, range, { config, options: { scanCode: opts.scanCode, local: opts.format !== 'markdown', scope: opts.scope, yours: opts.yours }, detectors: plugins.detectors });
    report.errors.push(...plugins.errors.map((e) => ({ detector: e.plugin, message: e.message })));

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
