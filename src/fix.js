import { spawnSync } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline/promises';
import { displayCommand } from './util.js';

async function confirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === '' || answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

/**
 * Run the steps a report suggests. Manual steps are listed, never executed.
 * Returns the number of failed steps.
 */
export async function runFixes(report, { root, yes = false, dryRun = false, colors, log = (s) => process.stderr.write(`${s}\n`) }) {
  const c = colors;
  const steps = report.commands.filter((cmd) => !cmd.manual && (cmd.run || cmd.action));
  const manual = report.commands.filter((cmd) => cmd.manual || (!cmd.run && !cmd.action));

  if (!steps.length) {
    log(` ${c.green('✔')} Nothing to run automatically.`);
    for (const m of manual) log(`   ${c.dim('still worth doing yourself:')} ${m.run ? displayCommand(m) : m.label}`);
    return 0;
  }

  log('');
  log(` ${c.bold('catchup will run:')}`);
  steps.forEach((s, i) => log(`   ${c.dim(`${i + 1}.`)} ${s.run ? c.bold(displayCommand(s)) : s.label}${s.risk === 'database' ? c.yellow('  (changes your local database)') : ''}`));
  log('');

  if (dryRun) return 0;
  if (!yes) {
    if (!process.stdin.isTTY) {
      log(` ${c.yellow('!')} Not an interactive terminal. Re-run with --yes to run these steps.`);
      return 1;
    }
    if (!(await confirm(` Run ${steps.length === 1 ? 'it' : `all ${steps.length}`}? ${c.dim('[Y/n]')} `))) {
      log(' Okay, nothing was run.');
      return 0;
    }
  }

  let failed = 0;
  for (const s of steps) {
    log('');
    log(` ${c.cyan('▶')} ${s.run ? c.bold(displayCommand(s)) : s.label}`);
    if (s.action) {
      try {
        s.action();
        log(`   ${c.green('✔ done')}`);
      } catch (err) {
        failed++;
        log(`   ${c.red(`✖ ${err.message}`)}`);
      }
      continue;
    }
    const started = Date.now();
    const res = spawnSync(s.run, { cwd: path.join(root, s.cwd || '.'), stdio: 'inherit', shell: true });
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    if (res.status === 0) log(`   ${c.green(`✔ done in ${secs}s`)}`);
    else {
      failed++;
      log(`   ${c.red(`✖ failed (exit ${res.status ?? res.signal}). Continuing with the next step.`)}`);
    }
  }

  log('');
  if (manual.length) {
    log(` ${c.bold('Still to do yourself:')}`);
    for (const m of manual) log(`   ${c.green('→')} ${m.run ? displayCommand(m) : m.label}`);
    log('');
  }
  log(failed ? ` ${c.red(`${failed} step${failed === 1 ? '' : 's'} failed.`)} Scroll up for details.` : ` ${c.green('✔')} ${c.bold("You're caught up.")}`);
  log('');
  return failed;
}
