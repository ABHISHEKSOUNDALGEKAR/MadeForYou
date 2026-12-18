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
  'Heads-up': '📣',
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
