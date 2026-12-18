// Small, dependency-free parsers for the manifest and lock formats catchup understands.
// Each returns a plain { name: version } map, or null when the text is missing or unreadable.

import { safeJson } from './util.js';

/** Cargo.lock, poetry.lock, uv.lock, pdm.lock: [[package]] tables with name/version. */
export function parseTomlLock(text) {
  if (text == null) return null;
  const out = {};
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = block.match(/^name\s*=\s*"([^"]+)"/m);
    const version = block.match(/^version\s*=\s*"([^"]+)"/m);
    if (!name) continue;
    const v = version ? version[1] : '?';
    out[name[1]] = out[name[1]] ? [...new Set([...out[name[1]].split(', '), v])].sort().join(', ') : v;
  }
  return out;
}

/** requirements.txt and friends. */
export function parseRequirements(text) {
  if (text == null) return null;
  const out = {};
  for (let line of text.split('\n')) {
    line = line.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(.*)$/);
    if (!m) continue;
    const spec = m[3].split(';')[0].trim().replace(/^==\s*/, '');
    out[m[1].toLowerCase()] = spec || '*';
  }
  return out;
}

/** Pipfile.lock */
export function parsePipfileLock(text) {
  const json = safeJson(text);
  if (!json) return null;
  const out = {};
  for (const section of ['default', 'develop']) {
    for (const [name, info] of Object.entries(json[section] || {})) {
      out[name] = String(info.version || '*').replace(/^==/, '');
    }
  }
  return out;
}

/** go.mod require directives. */
export function parseGoMod(text) {
  if (text == null) return null;
  const out = {};
  let inBlock = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (/^require\s*\($/.test(line)) {
      inBlock = true;
      continue;
    }
    if (inBlock && line === ')') {
      inBlock = false;
      continue;
    }
    const m = inBlock ? line.match(/^(\S+)\s+(\S+)/) : line.match(/^require\s+(\S+)\s+(\S+)/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** The `go` and `toolchain` directives of go.mod. */
export function parseGoDirective(text) {
  if (text == null) return null;
  const go = text.match(/^go\s+(\S+)/m);
  const tc = text.match(/^toolchain\s+(\S+)/m);
  if (!go && !tc) return null;
  return [go && `go ${go[1]}`, tc && `toolchain ${tc[1]}`].filter(Boolean).join(', ');
}

/** Gemfile.lock specs section. */
export function parseGemfileLock(text) {
  if (text == null) return null;
  const out = {};
  for (const m of text.matchAll(/^ {4}([A-Za-z0-9._-]+) \(([^)]+)\)$/gm)) out[m[1]] = m[2];
  return out;
}

/** composer.lock */
export function parseComposerLock(text) {
  const json = safeJson(text);
  if (!json) return null;
  const out = {};
  for (const p of [...(json.packages || []), ...(json['packages-dev'] || [])]) out[p.name] = p.version;
  return out;
}

/** pubspec.lock */
export function parsePubspecLock(text) {
  if (text == null) return null;
  const out = {};
  let current = null;
  for (const line of text.split('\n')) {
    const pkg = line.match(/^ {2}([A-Za-z0-9_]+):\s*$/);
    if (pkg) {
      current = pkg[1];
      continue;
    }
    const ver = line.match(/^ {4}version:\s*"?([^"\s]+)"?/);
    if (ver && current) out[current] = ver[1];
  }
  return out;
}

/** mix.lock */
export function parseMixLock(text) {
  if (text == null) return null;
  const out = {};
  for (const m of text.matchAll(/^\s*"([^"]+)":\s*\{:(?:hex|git),\s*(?::[^,]+,\s*)?"([^"]+)"/gm)) out[m[1]] = m[2];
  return out;
}

/** Swift Package.resolved (v1 and v2+). */
export function parsePackageResolved(text) {
  const json = safeJson(text);
  if (!json) return null;
  const pins = json.pins || (json.object && json.object.pins) || [];
  const out = {};
  for (const p of pins) {
    const name = p.identity || p.package;
    const st = p.state || {};
    out[name] = st.version || (st.revision ? st.revision.slice(0, 7) : st.branch || '?');
  }
  return out;
}

/** Podfile.lock */
export function parsePodfileLock(text) {
  if (text == null) return null;
  const out = {};
  for (const m of text.matchAll(/^ {2}- "?([^\s("]+) \(([^)]+)\)/gm)) out[m[1]] = m[2];
  return out;
}

/** package-lock.json v2/v3: top-level installed packages only. */
export function parseNpmLock(text) {
  const json = safeJson(text);
  if (!json) return null;
  const out = {};
  if (json.packages) {
    for (const [p, info] of Object.entries(json.packages)) {
      if (!p.startsWith('node_modules/') || p.lastIndexOf('node_modules/') !== 0) continue;
      out[p.slice('node_modules/'.length)] = info.version;
    }
  } else if (json.dependencies) {
    for (const [name, info] of Object.entries(json.dependencies)) out[name] = info.version;
  }
  return out;
}

/** KEY=value pairs from a dotenv-style file. Returns a Map to keep order. */
export function parseDotenv(text) {
  if (text == null) return null;
  const out = new Map();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.startsWith('#') ? '' : value.replace(/\s+#.*$/, '');
    out.set(m[1], value);
  }
  return out;
}

/** asdf / mise .tool-versions */
export function parseToolVersions(text) {
  if (text == null) return null;
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [tool, ...versions] = line.split(/\s+/);
    out[tool] = versions.join(' ');
  }
  return out;
}

/** mise.toml [tools] table. */
export function parseMiseToml(text) {
  if (text == null) return null;
  const out = {};
  const section = text.split(/^\[tools\]\s*$/m)[1];
  if (!section) return out;
  for (const line of section.split('\n')) {
    if (/^\s*\[/.test(line)) break;
    const m = line.match(/^\s*"?([\w@/.:-]+)"?\s*=\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * Services of a docker compose file, with their image (if any).
 * A deliberately small YAML reader: it only looks at the `services:` block.
 */
export function parseComposeServices(text) {
  if (text == null) return null;
  const out = {};
  const lines = text.split('\n');
  let i = lines.findIndex((l) => /^services:\s*$/.test(l));
  if (i === -1) return out;
  let indent = null;
  let current = null;
  for (i += 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const lead = line.match(/^ */)[0].length;
    if (lead === 0) break;
    if (indent == null) indent = lead;
    if (lead === indent) {
      const m = line.trim().match(/^["']?([\w.-]+)["']?:/);
      if (m) {
        current = m[1];
        out[current] = '';
      }
    } else if (current) {
      const img = line.trim().match(/^image:\s*["']?([^"'\s]+)/);
      if (img && lead === indent * 2) out[current] = img[1];
    }
  }
  return out;
}

/** Makefile targets. */
export function parseMakeTargets(text) {
  if (text == null) return null;
  const out = new Set();
  for (const m of text.matchAll(/^([A-Za-z0-9][A-Za-z0-9_.\-/]*)\s*:(?![=:])/gm)) {
    if (!m[1].startsWith('.')) out.add(m[1]);
  }
  return out;
}

/** justfile recipes. */
export function parseJustRecipes(text) {
  if (text == null) return null;
  const out = new Set();
  for (const m of text.matchAll(/^@?([A-Za-z0-9_-]+)(?:\s+[^:\n]*)?:(?!=)/gm)) {
    if (!['set', 'export', 'alias', 'import', 'mod'].includes(m[1])) out.add(m[1]);
  }
  return out;
}
