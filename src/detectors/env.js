import { parseDotenv } from '../parsers.js';
import { baseOf, dirOf, joinPath } from '../util.js';
import fs from 'node:fs';
import path from 'node:path';

export const TEMPLATE_RE = /^(\.env(\.[\w-]+)*\.(example|sample|template|dist|defaults|tpl)|env\.(example|sample|template)|\.env\.[\w.-]*example)$/i;
const SECRETISH = /(secret|token|password|passwd|private|api[_-]?key|credential|dsn)/i;

/** Where the developer's real env file for a template lives: .env.example → .env, .env.test.example → .env.test */
export function localEnvFor(templatePath) {
  const dir = dirOf(templatePath);
  const base = baseOf(templatePath);
  let local = base.replace(/\.(example|sample|template|dist|defaults|tpl)$/i, '');
  if (local === base || local === 'env') local = '.env';
  return joinPath(dir, local);
}

// Patterns for reading environment variables in the languages people use most.
const CODE_PATTERNS = [
  /process\.env\.([A-Z_][A-Z0-9_]*)/g,
  /process\.env\[\s*['"`]([A-Z_][A-Z0-9_]*)['"`]\s*\]/g,
  /import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g,
  /Deno\.env\.get\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /Bun\.env\.([A-Z_][A-Z0-9_]*)/g,
  /os\.environ(?:\.get)?\(?\s*\[?\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /os\.getenv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /\benv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /ENV(?:\.fetch\(\s*|\[\s*)['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /os\.(?:Getenv|LookupEnv)\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /env::var(?:_os)?\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /System\.getenv\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /Environment\.GetEnvironmentVariable\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /getenv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
];
const CODE_GLOBS = ['*.js', '*.mjs', '*.cjs', '*.jsx', '*.ts', '*.mts', '*.cts', '*.tsx', '*.vue', '*.svelte', '*.astro', '*.py', '*.rb', '*.go', '*.rs', '*.java', '*.kt', '*.cs', '*.php', '*.ex', '*.exs'];
const IGNORE_ENV = new Set(['NODE_ENV', 'CI', 'HOME', 'PATH', 'PWD', 'USER', 'SHELL', 'TERM', 'TMPDIR', 'LANG', 'DEBUG', 'PORT', 'HOST', 'HOSTNAME', 'TZ', 'MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL', 'VERCEL', 'GITHUB_ACTIONS', 'npm_package_version', 'npm_lifecycle_event']);

function mask(key, value) {
  if (!value) return '';
  if (SECRETISH.test(key)) return '';
  return value.length > 40 ? `${value.slice(0, 37)}…` : value;
}

export function appendToEnv(root, localFile, entries) {
  const target = path.join(root, localFile);
  const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  const lines = entries.map(([k, v]) => `${k}=${v ?? ''}`);
  const stamp = `# added by catchup on ${new Date().toISOString().slice(0, 10)}`;
  const sep = existing && !existing.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(target, `${existing}${sep}${existing ? '\n' : ''}${stamp}\n${lines.join('\n')}\n`);
}

export default {
  id: 'env',
  detect(ctx) {
    const findings = [];
    const documented = new Set();

    for (const c of ctx.changes.filter((ch) => TEMPLATE_RE.test(baseOf(ch.path)))) {
      const before = parseDotenv(ctx.show('from', c.oldPath)) || new Map();
      const after = parseDotenv(ctx.show('to', c.path)) || new Map();
      for (const k of after.keys()) documented.add(k);
      const localFile = localEnvFor(c.path);
      // In CI and PR reports there is no "your machine", so skip local comparisons.
      const localText = ctx.options.local === false ? undefined : ctx.readLocal(localFile);
      const local = parseDotenv(localText);

      const items = [];
      const missing = [];
      for (const [k, v] of after) {
        if (!before.has(k)) {
          const isMissing = local ? !local.has(k) && !(k in process.env) : false;
          if (isMissing) missing.push([k, v]);
          const shown = mask(k, v);
          items.push({ kind: 'add', text: shown ? `${k} (example: ${shown})` : k, note: isMissing ? `missing from your ${baseOf(localFile)}` : undefined, warn: isMissing });
        } else if (before.get(k) !== v && mask(k, v)) {
          items.push({ kind: 'change', text: `${k} default: ${mask(k, before.get(k)) || '(empty)'} → ${mask(k, v)}` });
        }
      }
      for (const k of before.keys()) if (!after.has(k)) items.push({ kind: 'remove', text: k, note: 'no longer used' });
      if (!items.length) continue;

      const commands = [];
      if (localText === null && ctx.existsLocal(c.path)) {
        commands.push({ run: `cp ${baseOf(c.path)} ${baseOf(localFile)}`, cwd: dirOf(c.path), why: `you don't have a ${baseOf(localFile)} yet` });
      } else if (missing.length) {
        commands.push({
          label: `append ${missing.length} missing ${missing.length === 1 ? 'key' : 'keys'} to ${localFile} (with example values)`,
          action: () => appendToEnv(ctx.root, localFile, missing),
          why: 'then fill in real values',
        });
      }
      findings.push({
        category: 'Environment',
        title: c.path,
        level: missing.length || localText === null ? 'action' : 'info',
        items,
        commands,
      });
    }

    // New environment variables referenced in code that no template documents.
    if (ctx.options.scanCode !== false) {
      const lines = ctx.addedLines(CODE_GLOBS.map((g) => `:(glob)**/${g}`));
      const added = new Map();
      const removed = new Set();
      for (const { file, text, added: isAdded } of lines) {
        if (/(^|\/)(node_modules|vendor|dist|build|\.next)\//.test(file) || /\.(test|spec)\.\w+$/.test(file)) continue;
        for (const re of CODE_PATTERNS) {
          for (const m of text.matchAll(re)) {
            if (isAdded) {
              if (!added.has(m[1])) added.set(m[1], file);
            } else removed.add(m[1]);
          }
        }
      }
      // Anything documented in any template at the new revision counts as known.
      for (const f of ctx.tree('to')) {
        if (TEMPLATE_RE.test(baseOf(f))) for (const k of (parseDotenv(ctx.show('to', f)) || new Map()).keys()) documented.add(k);
      }
      const localEnv = parseDotenv(ctx.readLocal('.env')) || new Map();
      const fresh = [...added].filter(([k]) => !removed.has(k) && !documented.has(k) && !IGNORE_ENV.has(k) && !k.startsWith('npm_'));
      if (fresh.length) {
        findings.push({
          category: 'Environment',
          title: 'new variables read by code (not in any .env template)',
          level: 'warn',
          items: fresh.map(([k, file]) => {
            const isSet = ctx.options.local === false || localEnv.has(k) || k in process.env;
            return { kind: 'warn', text: k, note: `${file}${isSet ? '' : ' · not set on this machine'}`, warn: !isSet };
          }),
          commands: [],
        });
      }
    }
    return findings;
  },
};
