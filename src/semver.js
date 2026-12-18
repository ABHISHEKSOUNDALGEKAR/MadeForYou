import { parseVersion } from './util.js';

/**
 * A small subset of semver range matching, enough for the ranges people put in
 * engines, requires-python and version pin files:
 *   ">=18", "^20.1", "~3.11", "18.x", "20", ">=18 <21", "18 || 20 || >=22", "3.11.*", "~=3.10"
 * Returns null when the range is not understood, so callers can stay quiet.
 */
export function satisfies(version, range) {
  const have = parseVersion(version);
  if (!have || range == null) return null;
  const text = String(range).trim().replace(/^v/, '');
  if (!text || text === '*' || /^(latest|lts|stable|system)/i.test(text)) return true;
  const alternatives = text.split('||').map((s) => s.trim()).filter(Boolean);
  let understood = false;
  for (const alt of alternatives) {
    const parts = alt.replace(/,/g, ' ').replace(/(>=|<=|>|<|=|\^|~=|~)\s+/g, '$1').split(/\s+/).filter(Boolean);
    let ok = true;
    for (const part of parts) {
      const r = comparator(have, part);
      if (r === null) return null;
      understood = true;
      if (!r) ok = false;
    }
    if (ok && parts.length) return true;
  }
  return understood ? false : null;
}

function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

function comparator(have, part) {
  const m = part.match(/^(>=|<=|>|<|==|=|\^|~=|~)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?/);
  if (!m) return null;
  const op = m[1] || '';
  const raw = [m[2], m[3], m[4]];
  const wild = raw.findIndex((x) => x === undefined || /^[xX*]$/.test(x));
  const given = wild === -1 ? 3 : wild;
  const want = raw.map((x) => (x === undefined || /^[xX*]$/.test(x) ? 0 : Number(x)));

  switch (op) {
    case '>=':
      return cmp(have, want) >= 0;
    case '>':
      return given < 3 ? cmp(bump(want, given), have) <= 0 : cmp(have, want) > 0;
    case '<=':
      return given < 3 ? cmp(have, bump(want, given)) < 0 : cmp(have, want) <= 0;
    case '<':
      return cmp(have, want) < 0;
    case '^': {
      const lead = want[0] !== 0 || given === 1 ? 0 : want[1] !== 0 || given === 2 ? 1 : 2;
      return cmp(have, want) >= 0 && cmp(have, bump(want, lead + 1)) < 0;
    }
    case '~':
      return cmp(have, want) >= 0 && cmp(have, bump(want, Math.min(given, 2) === 1 ? 1 : 2)) < 0;
    case '~=':
      // Python's "compatible release": ~=3.10 means >=3.10, ==3.*
      return cmp(have, want) >= 0 && cmp(have, bump(want, Math.max(1, given - 1))) < 0;
    default:
      // A bare or "=" version matches everything it names: "20" is any 20.x.y.
      return cmp(have, want) >= 0 && cmp(have, bump(want, given)) < 0;
  }
}

/** The smallest version above every version that starts with the first `n` parts of v. */
function bump(v, n) {
  if (n >= 3) return [v[0], v[1], v[2] + 1];
  const out = [0, 0, 0];
  for (let i = 0; i < n; i++) out[i] = v[i];
  out[n - 1] += 1;
  return out;
}
