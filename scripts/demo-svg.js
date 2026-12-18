// Renders `catchup demo` into terminal screenshots for the README.
// Usage: node scripts/demo-svg.js            → docs/demo.svg, docs/demo-digest.svg, docs/demo-doctor.svg
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = [
  { args: [], file: 'demo.svg', title: '~/acme-shop — git pull &amp;&amp; catchup' },
  { args: ['digest'], file: 'demo-digest.svg', title: '~/acme-shop — catchup digest 1w', cut: /What this means for your machine/ },
  { args: ['doctor'], file: 'demo-doctor.svg', title: '~/acme-shop — catchup doctor' },
];

for (const shot of SHOTS) render(shot);

function render({ args, file, title, cut }) {
const res = spawnSync(process.execPath, [path.join(root, 'bin', 'catchup.js'), 'demo', ...args], { encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '1' } });
let lines = res.stdout
  .replace(/\n+$/, '')
  .replace(/\/\S*catchup-demo-\w+/g, '~/acme-shop')
  .split('\n')
  .filter((l) => !/throwaway demo|Try it on your own/.test(l));
if (cut) {
  const i = lines.findIndex((l) => cut.test(l));
  // Keep the story; end on the divider so the picture stays short.
  if (i > 0) lines = lines.slice(0, i - 1);
}

const PALETTE = { 31: '#ff6b6b', 32: '#5af78e', 33: '#f3f99d', 34: '#57c7ff', 35: '#ff6ac1', 36: '#9aedfe', 90: '#7b8496' };
const FG = '#e6e6e6';
const BG = '#1a1b26';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CHAR_W = 8.4;
const LINE_H = 19;
const PAD_X = 22;
const TOP = 52;
const width = Math.ceil(Math.max(...lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').length)) * CHAR_W + PAD_X * 2);
const height = TOP + lines.length * LINE_H + 18;

const rows = lines.map((line, i) => {
  const state = { bold: false, dim: false, inverse: false, color: null };
  const spans = [];
  let x = 0;
  for (const part of line.split(/(\x1b\[[0-9;]*m)/)) {
    const m = part.match(/^\x1b\[([0-9;]*)m$/);
    if (m) {
      for (const code of m[1].split(';').map(Number)) {
        if (code === 1) state.bold = true;
        else if (code === 2) state.dim = true;
        else if (code === 22) state.bold = state.dim = false;
        else if (code === 7) state.inverse = true;
        else if (code === 27) state.inverse = false;
        else if (code === 39) state.color = null;
        else if (PALETTE[code]) state.color = PALETTE[code];
      }
      continue;
    }
    if (!part) continue;
    const y = TOP + i * LINE_H;
    if (state.inverse) {
      spans.push(`<rect x="${(PAD_X + x * CHAR_W).toFixed(1)}" y="${y - 14}" width="${(part.length * CHAR_W).toFixed(1)}" height="19" rx="3" fill="#bb9af7"/>`);
    }
    const fill = state.inverse ? BG : state.color || FG;
    const attrs = [`x="${(PAD_X + x * CHAR_W).toFixed(1)}"`, `y="${y}"`, `fill="${fill}"`];
    if (state.bold) attrs.push('font-weight="700"');
    if (state.dim) attrs.push('opacity="0.55"');
    spans.push(`<text ${attrs.join(' ')} xml:space="preserve">${esc(part)}</text>`);
    x += part.length;
  }
  return spans.join('');
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace" font-size="14">
<rect width="100%" height="100%" rx="10" fill="${BG}"/>
<circle cx="20" cy="18" r="6" fill="#ff5f57"/><circle cx="40" cy="18" r="6" fill="#febc2e"/><circle cx="60" cy="18" r="6" fill="#28c840"/>
<text x="${width / 2}" y="22" fill="#7b8496" font-size="12" text-anchor="middle">${title}</text>
${rows.join('\n')}
</svg>
`;
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', file), svg);
console.log(`wrote docs/${file} (${width}x${height})`);
}
