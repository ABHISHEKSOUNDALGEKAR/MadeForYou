import { displayCommand, plural, relativeTime } from './util.js';

// ---------- colors ----------

export function makeColors(enabled) {
  const wrap = (open, close) => (s) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    blue: wrap(34, 39),
    magenta: wrap(35, 39),
    cyan: wrap(36, 39),
    gray: wrap(90, 39),
    inverse: wrap(7, 27),
  };
}

export function colorEnabled(stream = process.stdout, flags = {}) {
  if (flags.color === false || 'NO_COLOR' in process.env) return false;
  if (flags.color === true || ('FORCE_COLOR' in process.env && process.env.FORCE_COLOR !== '0')) return true;
  return !!stream.isTTY && process.env.TERM !== 'dumb';
}

const SYMBOL = { add: '+', remove: '-', up: '↑', down: '↓', change: '~', warn: '!', info: '•' };

function itemColor(c, item) {
  if (item.warn) return c.yellow;
  return { add: c.green, remove: c.red, up: c.cyan, down: c.yellow, change: c.blue, warn: c.yellow, info: c.gray }[item.kind] || ((s) => s);
}

const LEVEL_MARK = { action: '●', warn: '▲', info: '○' };

function header(report, c) {
  const { stats } = report;
  const lines = [];
  const span = report.fromDate && report.toDate && report.toDate > report.fromDate ? `${relativeTime(report.fromDate, report.toDate)} of history` : null;
  lines.push(`${c.inverse(c.bold(' catchup '))} ${c.dim(report.label)}`);
  const facts = [
    `${c.bold(report.fromShort)} ${c.dim('→')} ${c.bold(report.toShort)}`,
    plural(stats.commits, 'commit'),
    stats.authors.length ? plural(stats.authors.length, 'person', 'people') : null,
    plural(stats.files, 'file'),
    span,
  ].filter(Boolean);
  lines.push(facts.join(c.dim('  ·  ')));
  if (stats.workspaces && stats.workspaces.length) {
    const shown = stats.workspaces.slice(0, 5);
    lines.push(c.dim(`workspaces changed: ${shown.join(', ')}${stats.workspaces.length > shown.length ? ` +${stats.workspaces.length - shown.length} more` : ''}`));
  }
  if (stats.scope) lines.push(c.dim(`focused on ${stats.scope.join(', ')}${stats.hiddenByScope ? ` (${plural(stats.hiddenByScope, 'file')} elsewhere hidden)` : ''}`));
  if (stats.topAreas.length && stats.files > 3) {
    lines.push(c.dim(`most active: ${stats.topAreas.map((a) => `${a.name} (${a.count})`).join(', ')}`));
  }
  return lines;
}

/** Human-friendly terminal report. */
export function renderTerminal(report, { colors = makeColors(false), all = false, compact = false, maxItems = 6 } = {}) {
  const c = colors;
  const out = [];
  if (!compact) out.push('', ...header(report, c).map((l) => ` ${l}`));
  else out.push('', ` ${c.inverse(c.bold(' catchup '))} ${c.dim(`${report.label}: ${report.fromShort} → ${report.toShort}`)}`);

  if (!report.findings.length) {
    out.push('', ` ${c.green('✔')} ${report.stats.files ? "You're all caught up. Nothing in these changes needs action on your machine." : 'No changes to catch up on.'}`, '');
    return out.join('\n');
  }

  let category = null;
  for (const f of report.findings) {
    if (f.category !== category) {
      category = f.category;
      out.push('', ` ${c.bold(c.magenta(category.toUpperCase()))}`);
    }
    const mark = f.level === 'action' ? c.cyan(LEVEL_MARK.action) : f.level === 'warn' ? c.yellow(LEVEL_MARK.warn) : c.gray(LEVEL_MARK.info);
    const scope = f.scope && f.scope !== '.' ? c.dim(` in ${f.scope}/`) : '';
    const summary = f.summary ? c.dim(`  ${f.summary}`) : '';
    out.push(` ${mark} ${c.bold(f.title)}${scope}${summary}`);

    const limit = all || f.noTruncate ? Infinity : maxItems;
    for (const item of f.items.slice(0, limit)) {
      const col = itemColor(c, item);
      const note = item.note ? `  ${item.warn ? c.yellow(item.note) : item.note === 'major' ? c.yellow(c.bold('major')) : c.dim(item.note)}` : '';
      out.push(`     ${col(SYMBOL[item.kind] || '•')} ${item.kind === 'info' ? c.dim(item.text) : item.text}${note}`);
    }
    if (f.items.length > limit) out.push(c.dim(`     … ${f.items.length - limit} more (use --all)`));
    for (const cmd of f.commands || []) {
      if (cmd.run) out.push(`     ${c.green('$')} ${c.bold(displayCommand(cmd))}${cmd.manual ? c.dim('  (run yourself)') : ''}${cmd.why ? c.dim(`  # ${cmd.why}`) : ''}`);
      else out.push(`     ${c.green('→')} ${cmd.label}${cmd.why ? c.dim(`  (${cmd.why})`) : ''}`);
    }
  }

  out.push('');
  const runnable = report.commands.filter((cmd) => !cmd.manual);
  if (runnable.length) {
    out.push(` ${c.dim('─'.repeat(52))}`);
    out.push(` ${c.cyan('▶')} ${c.bold(plural(runnable.length, 'step'))} can be run for you:  ${c.green(c.bold('catchup --fix'))}`);
    out.push('');
  }
  for (const e of report.errors || []) out.push(c.dim(` (the ${e.detector} check failed: ${e.message})`));
  return out.join('\n');
}

// ---------- markdown ----------

const MD_ICON = { add: '➕', remove: '➖', up: '⬆️', down: '⬇️', change: '✏️', warn: '⚠️', info: 'ℹ️' };
const CATEGORY_ICON = {
  Runtime: '🧰',
  Dependencies: '📦',
  Environment: '🔑',
  Database: '🗄️',
  'Code generation': '⚙️',
  Containers: '🐳',
  Repository: '🌿',
  'Project rules': '📏',
  Frameworks: '🧩',
  'Heads-up': '📣',
  'Your code': '👀',
  Editor: '🖊️',
  'Scripts & tasks': '🏃',
  Tooling: '🛠️',
};

const esc = (s) => String(s).replace(/([|`])/g, '\\$1');

/** Markdown for pull request comments and job summaries. */
export function renderMarkdown(report, { title = 'catchup', all = false, maxItems = 10 } = {}) {
  const { stats } = report;
  const out = [`<!-- catchup-report -->`, `### 🧭 ${title}`, ''];
  out.push(`\`${report.fromShort}\` → \`${report.toShort}\` · ${plural(stats.commits, 'commit')} · ${plural(stats.authors.length, 'author')} · ${plural(stats.files, 'file')} changed`, '');

  if (!report.findings.length) {
    out.push('✅ Nothing in this change needs action from people who pull it.');
    return out.join('\n');
  }

  const runnable = report.commands.filter((c) => c.run);
  if (runnable.length) {
    out.push('**After pulling this, run:**', '', '```sh', ...runnable.map((c) => displayCommand(c)), '```', '');
  }
  const todo = report.commands.filter((c) => !c.run);
  if (todo.length) out.push(...todo.map((c) => `- [ ] ${c.label}`), '');

  let category = null;
  for (const f of report.findings) {
    if (f.category !== category) {
      category = f.category;
      out.push(`#### ${CATEGORY_ICON[category] || '•'} ${category}`, '');
    }
    const scope = f.scope && f.scope !== '.' ? ` in \`${f.scope}/\`` : '';
    out.push(`**${f.title}**${scope}${f.summary ? ` — ${f.summary}` : ''}`, '');
    const limit = all || f.noTruncate ? Infinity : maxItems;
    for (const item of f.items.slice(0, limit)) {
      const note = item.note ? (item.note === 'major' ? ' **major**' : ` — _${esc(item.note)}_`) : '';
      out.push(`- ${MD_ICON[item.kind] || '•'} \`${esc(item.text)}\`${note}`);
    }
    if (f.items.length > limit) out.push(`- _…and ${f.items.length - limit} more_`);
    out.push('');
  }
  out.push(`<sub>Generated by <a href="https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou">catchup</a></sub>`);
  return out.join('\n');
}

// ---------- json ----------

export function renderJson(report) {
  const clean = {
    ...report,
    commands: report.commands.map(({ action, ...rest }) => ({ ...rest, display: rest.run ? displayCommand(rest) : rest.label })),
    findings: report.findings.map((f) => ({ ...f, commands: (f.commands || []).map(({ action, ...rest }) => rest) })),
  };
  return JSON.stringify(clean, null, 2);
}

// ---------- doctor ----------

const DOCTOR_MARK = { ok: '✔', fail: '✖', warn: '▲', info: '○' };
const DOCTOR_MD = { ok: '✅', fail: '❌', warn: '⚠️', info: 'ℹ️' };

function doctorColor(c, status) {
  return { ok: c.green, fail: c.red, warn: c.yellow, info: c.gray }[status] || ((s) => s);
}

function doctorSummary(report) {
  const { counts } = report;
  const parts = [plural(report.checks.length, 'check')];
  if (counts.fail) parts.push(plural(counts.fail, 'problem'));
  if (counts.warn) parts.push(plural(counts.warn, 'warning'));
  return parts;
}

/** Terminal output for `catchup doctor`. */
export function renderDoctor(report, { colors = makeColors(false), all = false, quiet = false, maxItems = 6 } = {}) {
  const c = colors;
  const out = ['', ` ${c.inverse(c.bold(' catchup doctor '))} ${c.dim(`${report.root}${report.branch ? ` (${report.branch})` : ''}`)}`];
  out.push(` ${doctorSummary(report).join(c.dim('  ·  '))}`);

  if (!report.checks.length) {
    out.push('', ` ${c.dim('Nothing to check: catchup found no runtimes, package managers or env templates here.')}`, '');
    return out.join('\n');
  }

  let category = null;
  for (const check of report.checks) {
    if (quiet && check.status === 'ok') continue;
    if (check.category !== category) {
      category = check.category;
      out.push('', ` ${c.bold(c.magenta(category.toUpperCase()))}`);
    }
    const col = doctorColor(c, check.status);
    const detail = check.detail ? `  ${check.status === 'ok' ? c.dim(check.detail) : col(check.detail)}` : '';
    out.push(` ${col(DOCTOR_MARK[check.status])} ${check.status === 'ok' ? check.title : c.bold(check.title)}${detail}`);
    if (check.status === 'ok') continue;
    const items = check.items || [];
    const limit = all ? Infinity : maxItems;
    for (const item of items.slice(0, limit)) {
      const icol = itemColor(c, item);
      out.push(`     ${icol(SYMBOL[item.kind] || '•')} ${item.text}${item.note ? `  ${c.dim(item.note)}` : ''}`);
    }
    if (items.length > limit) out.push(c.dim(`     … ${items.length - limit} more (use --all)`));
    for (const cmd of check.commands || []) {
      if (cmd.run) out.push(`     ${c.green('$')} ${c.bold(displayCommand(cmd))}${cmd.manual ? c.dim('  (run yourself)') : ''}${cmd.why ? c.dim(`  # ${cmd.why}`) : ''}`);
      else out.push(`     ${c.green('→')} ${cmd.label}${cmd.why ? c.dim(`  (${cmd.why})`) : ''}`);
    }
  }

  out.push('');
  const runnable = report.commands.filter((cmd) => !cmd.manual);
  if (report.counts.fail || report.counts.warn) {
    out.push(` ${c.dim('─'.repeat(52))}`);
    if (runnable.length) out.push(` ${c.cyan('▶')} ${c.bold(plural(runnable.length, 'fix', 'fixes'))} can be run for you:  ${c.green(c.bold('catchup doctor --fix'))}`);
    else out.push(` ${c.yellow('▲')} The fixes above need you. Run ${c.bold('catchup doctor')} again when you're done.`);
    out.push('');
  } else {
    out.push(` ${c.green('✔')} ${c.bold('Ready to go.')} This machine has everything this project asks for.`, '');
  }
  for (const e of report.errors || []) out.push(c.dim(` (the ${e.detector} checks failed: ${e.message})`));
  return out.join('\n');
}

export function renderDoctorMarkdown(report) {
  const out = ['### 🩺 catchup doctor', '', doctorSummary(report).join(' · '), ''];
  for (const check of report.checks) {
    out.push(`- ${DOCTOR_MD[check.status]} **${esc(check.title)}**${check.detail ? ` — ${esc(check.detail)}` : ''}`);
    for (const item of check.status === 'ok' ? [] : check.items || []) out.push(`  - \`${esc(item.text)}\`${item.note ? ` _${esc(item.note)}_` : ''}`);
    for (const cmd of check.status === 'ok' ? [] : check.commands || []) out.push(`  - ${cmd.run ? `\`${esc(displayCommand(cmd))}\`` : esc(cmd.label)}`);
  }
  return out.join('\n');
}

export function renderDoctorJson(report) {
  const strip = (cmds) => (cmds || []).map(({ action, ...rest }) => ({ ...rest, display: rest.run ? displayCommand(rest) : rest.label }));
  return JSON.stringify({ ...report, commands: strip(report.commands), checks: report.checks.map((ch) => ({ ...ch, commands: strip(ch.commands) })) }, null, 2);
}

// ---------- digest ----------

const shortDate = (d) => d.toISOString().slice(0, 10);

/** Terminal output for `catchup digest`: the story first, then the usual briefing. */
export function renderDigest(digest, report, { colors = makeColors(false), all = false, maxItems = 6 } = {}) {
  const c = colors;
  const out = [];
  const span = report.fromDate && report.toDate && report.toDate > report.fromDate ? `${relativeTime(report.fromDate, report.toDate)} of history` : null;
  out.push('', ` ${c.inverse(c.bold(' catchup digest '))} ${c.dim(report.label)}`);
  out.push(` ${[`${c.bold(report.fromShort)} ${c.dim('→')} ${c.bold(report.toShort)}`, plural(digest.commits, 'commit'), digest.merges ? plural(digest.merges, 'merge') : null, plural(digest.people.length, 'person', 'people'), `${c.green(`+${digest.totals.added}`)} ${c.red(`-${digest.totals.removed}`)}`, span].filter(Boolean).join(c.dim('  ·  '))}`);

  if (!digest.commits) {
    out.push('', ` ${c.dim('No commits in this range.')}`, '');
    return out.join('\n');
  }
  const limit = all ? Infinity : maxItems;
  const section = (title) => out.push('', ` ${c.bold(c.magenta(title))}`);

  if (digest.releases.length) {
    section('RELEASES');
    for (const r of digest.releases) out.push(` ${c.cyan('◆')} ${c.bold(r.name)}  ${c.dim(shortDate(r.date))}`);
  }
  if (digest.breaking.length) {
    section('BREAKING');
    for (const b of digest.breaking.slice(0, limit)) out.push(` ${c.yellow('!')} ${b.scope ? c.dim(`${b.scope}: `) : ''}${b.text}  ${c.dim(`${b.sha} · ${b.author}`)}`);
  }
  for (const g of digest.highlights) {
    section(g.title.toUpperCase());
    const mark = { new: c.green('+'), fixed: c.cyan('✓'), faster: c.cyan('»'), removed: c.red('-') }[g.id];
    for (const it of g.items.slice(0, limit)) out.push(` ${mark} ${it.scope ? c.dim(`${it.scope}: `) : ''}${it.text}  ${c.dim(it.author)}`);
    if (g.items.length > limit) out.push(c.dim(`   … ${g.items.length - limit} more (use --all)`));
  }
  const rest = [digest.other && plural(digest.other, 'other change'), digest.chores && plural(digest.chores, 'chore')].filter(Boolean);
  if (rest.length) out.push(c.dim(`   and ${rest.join(' and ')} (refactors, docs, tests, CI)`));

  section('WHO WORKED ON WHAT');
  const people = digest.people.filter((p) => !p.bot);
  const bots = digest.people.filter((p) => p.bot);
  const width = Math.min(24, Math.max(...people.map((p) => p.name.length), 4));
  for (const p of people.slice(0, all ? Infinity : 8)) out.push(` ${c.bold(p.name.padEnd(width))}  ${c.dim(plural(p.commits, 'commit').padEnd(11))} ${p.areas.join(', ')}`.trimEnd());
  if (people.length > 8 && !all) out.push(c.dim(`   … ${people.length - 8} more people`));
  if (bots.length) out.push(c.dim(`   plus ${bots.map((b) => `${b.name} (${b.commits})`).join(', ')}`));

  if (digest.areas.length) {
    section('WHERE');
    const max = Math.max(...digest.areas.map((a) => a.added + a.removed), 1);
    const w = Math.max(...digest.areas.map((a) => a.name.length));
    for (const a of digest.areas) {
      const bar = '█'.repeat(Math.max(1, Math.round(((a.added + a.removed) / max) * 20)));
      out.push(` ${a.name.padEnd(w)}  ${c.cyan(bar)} ${c.dim(`${plural(a.files, 'file')}  +${a.added} -${a.removed}`)}`);
    }
  }

  const f = digest.files;
  const struct = [];
  if (digest.newDirs.length) struct.push(...digest.newDirs.slice(0, limit).map((d) => ` ${c.green('+')} ${d}/  ${c.dim('new folder')}`));
  if (digest.goneDirs.length) struct.push(...digest.goneDirs.slice(0, limit).map((d) => ` ${c.red('-')} ${d}/  ${c.dim('folder removed')}`));
  if (digest.renamed.length) struct.push(...digest.renamed.slice(0, limit).map((r) => ` ${c.blue('~')} ${r.from} ${c.dim('→')} ${r.to}`));
  if (digest.renamed.length > limit) struct.push(c.dim(`   … ${digest.renamed.length - limit} more renames`));
  if (digest.hotFiles.length) struct.push(` ${c.dim('busiest files:')} ${digest.hotFiles.map((h) => `${h.path} ${c.dim(`(${h.count}×)`)}`).join(', ')}`);
  const fileLine = [f.added && `${f.added} added`, f.modified && `${f.modified} modified`, f.deleted && `${f.deleted} deleted`, f.renamed && `${f.renamed} renamed`].filter(Boolean).join(' · ');
  if (fileLine || struct.length) {
    section('FILES');
    if (fileLine) out.push(` ${c.dim(fileLine)}`);
    out.push(...struct);
  }

  // Then: what you need to do about it.
  out.push('', ` ${c.dim('─'.repeat(52))}`, ` ${c.bold('What this means for your machine')}`);
  const brief = renderTerminal(report, { colors, all, compact: true }).split('\n').slice(2);
  out.push(...brief);
  return out.join('\n');
}

export function renderDigestMarkdown(digest, report, { all = false, maxItems = 10, title = 'catchup digest' } = {}) {
  const out = ['<!-- catchup-digest -->', `### 📰 ${title}`, ''];
  out.push(`${report.label} · \`${report.fromShort}\` → \`${report.toShort}\` · ${plural(digest.commits, 'commit')} · ${plural(digest.people.length, 'person', 'people')} · +${digest.totals.added} −${digest.totals.removed}`, '');
  if (!digest.commits) {
    out.push('No commits in this range.');
    return out.join('\n');
  }
  const limit = all ? Infinity : maxItems;
  if (digest.releases.length) out.push('#### 🏷️ Releases', '', ...digest.releases.map((r) => `- **${esc(r.name)}** (${shortDate(r.date)})`), '');
  if (digest.breaking.length) out.push('#### ⚠️ Breaking', '', ...digest.breaking.slice(0, limit).map((b) => `- ${b.scope ? `**${esc(b.scope)}:** ` : ''}${esc(b.text)} (\`${b.sha}\`, ${esc(b.author)})`), '');
  const icon = { new: '✨', fixed: '🐛', faster: '⚡', removed: '🧹' };
  for (const g of digest.highlights) {
    out.push(`#### ${icon[g.id]} ${g.title}`, '');
    for (const it of g.items.slice(0, limit)) out.push(`- ${it.scope ? `**${esc(it.scope)}:** ` : ''}${esc(it.text)} (${esc(it.author)})`);
    if (g.items.length > limit) out.push(`- _…and ${g.items.length - limit} more_`);
    out.push('');
  }
  out.push('#### 👥 Who worked on what', '', '| Person | Commits | Mostly in |', '| --- | ---: | --- |');
  for (const p of digest.people.slice(0, all ? Infinity : 12)) out.push(`| ${esc(p.name)} | ${p.commits} | ${p.areas.map((a) => `\`${esc(a)}\``).join(', ')} |`);
  out.push('');
  if (digest.newDirs.length || digest.renamed.length) {
    out.push('#### 🗂️ Moved around', '');
    for (const d of digest.newDirs) out.push(`- ➕ new folder \`${esc(d)}/\``);
    for (const d of digest.goneDirs) out.push(`- ➖ removed folder \`${esc(d)}/\``);
    for (const r of digest.renamed.slice(0, limit)) out.push(`- ✏️ \`${esc(r.from)}\` → \`${esc(r.to)}\``);
    out.push('');
  }
  const brief = renderMarkdown(report, { all }).split('\n').slice(3);
  out.push('#### 🧭 What to run after pulling', '', ...brief);
  return out.join('\n');
}

// ---------- affected (monorepos) ----------

export function renderAffected(result, { colors = makeColors(false), label = '' } = {}) {
  const c = colors;
  const out = ['', ` ${c.inverse(c.bold(' catchup affected '))} ${c.dim(label)}`];
  if (!result.workspaces.length) {
    out.push('', ` ${c.gray('○')} No workspaces found here.`, c.dim('   catchup reads npm, yarn, pnpm and bun workspaces, Lerna, Nx, Cargo, go.work, uv, Gradle and Maven.'), '');
    return out.join('\n');
  }
  out.push(c.dim(` ${plural(result.affected.length, 'workspace')} of ${result.workspaces.length} affected`));
  if (!result.affected.length) {
    out.push('', ` ${c.green('✔')} No workspace is affected by these changes.`, '');
    return out.join('\n');
  }
  out.push('');
  const width = Math.min(40, Math.max(...result.affected.map((a) => a.name.length)));
  for (const a of result.affected) {
    const mark = a.reason === 'changed' ? c.cyan('●') : a.reason.startsWith('depends') ? c.blue('◐') : c.yellow('○');
    const files = a.files.length ? c.dim(` (${plural(a.files.length, 'file')})`) : '';
    out.push(` ${mark} ${c.bold(a.name.padEnd(width))}  ${c.dim(a.dir)}  ${a.reason === 'changed' ? 'changed' : c.dim(a.reason)}${files}`);
  }
  if (result.unowned.length) out.push('', c.dim(` ${plural(result.unowned.length, 'other file')} changed outside any workspace`));
  out.push('', c.dim(' Use it in scripts:  catchup affected --names   or   --paths   or   --json'), '');
  return out.join('\n');
}

export function renderAffectedMarkdown(result, { label = '' } = {}) {
  const out = ['<!-- catchup-affected -->', '### 🧭 Affected workspaces', ''];
  if (label) out.push(`_${label}_`, '');
  if (!result.affected.length) {
    out.push(result.workspaces.length ? '✅ No workspace is affected.' : 'No workspaces found.');
    return out.join('\n');
  }
  out.push('| Workspace | Folder | Why |', '| --- | --- | --- |');
  for (const a of result.affected) out.push(`| \`${esc(a.name)}\` | \`${esc(a.dir)}\` | ${esc(a.reason)}${a.files.length ? ` (${plural(a.files.length, 'file')})` : ''} |`);
  return out.join('\n');
}
