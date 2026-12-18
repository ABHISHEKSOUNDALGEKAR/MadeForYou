import { parseComposeServices } from '../parsers.js';
import { baseOf, dirOf } from '../util.js';

const COMPOSE_RE = /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/;
const DOCKERFILE_RE = /^(Dockerfile(\.[\w-]+)?|[\w.-]+\.Dockerfile|Containerfile)$/;
const DEFAULT_COMPOSE = new Set(['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']);

function composeCommand(file) {
  const dir = dirOf(file);
  const base = baseOf(file);
  return { run: DEFAULT_COMPOSE.has(base) ? 'docker compose up -d --build' : `docker compose -f ${base} up -d --build`, cwd: dir };
}

export default {
  id: 'containers',
  detect(ctx) {
    const findings = [];
    const composeChanges = ctx.changes.filter((c) => COMPOSE_RE.test(baseOf(c.path)));
    const dockerfiles = ctx.changes.filter((c) => DOCKERFILE_RE.test(baseOf(c.path)) || baseOf(c.path) === '.dockerignore');
    const devcontainer = ctx.changes.filter((c) => /(^|\/)\.devcontainer(\/|\.json$)/.test(c.path) || baseOf(c.path) === '.devcontainer.json');

    for (const c of composeChanges) {
      const a = parseComposeServices(ctx.show('from', c.oldPath)) || {};
      const b = parseComposeServices(ctx.show('to', c.path)) || {};
      const items = [];
      for (const s of Object.keys(b)) {
        if (!(s in a)) items.push({ kind: 'add', text: `service ${s}`, note: b[s] || undefined });
        else if (a[s] !== b[s] && a[s] && b[s]) items.push({ kind: 'up', text: `${s}: ${a[s]} → ${b[s]}` });
      }
      for (const s of Object.keys(a)) if (!(s in b)) items.push({ kind: 'remove', text: `service ${s}` });
      if (!items.length) items.push({ kind: 'change', text: `${c.path} changed` });
      findings.push({ category: 'Containers', title: `docker compose (${c.path})`, level: 'action', items, commands: c.status === 'D' ? [] : [composeCommand(c.path)] });
    }

    if (dockerfiles.length) {
      const items = [];
      for (const c of dockerfiles) {
        const from0 = (ctx.show('from', c.oldPath) || '').match(/^FROM\s+(\S+)/im);
        const from1 = (ctx.show('to', c.path) || '').match(/^FROM\s+(\S+)/im);
        if (from0 && from1 && from0[1] !== from1[1]) items.push({ kind: 'up', text: `${c.path}: base image ${from0[1]} → ${from1[1]}` });
        else items.push({ kind: c.status === 'A' ? 'add' : c.status === 'D' ? 'remove' : 'change', text: c.path });
      }
      const composeAtRoot = [...DEFAULT_COMPOSE].find((f) => ctx.existsAt('to', f));
      const alreadyCovered = composeChanges.length > 0;
      findings.push({
        category: 'Containers',
        title: 'container images',
        level: 'action',
        items,
        commands: alreadyCovered ? [] : [composeAtRoot ? composeCommand(composeAtRoot) : { run: 'docker build .', cwd: dirOf(dockerfiles[0].path), manual: true, why: 'rebuild any images you run locally' }],
      });
    }

    if (devcontainer.length) {
      findings.push({
        category: 'Containers',
        title: 'dev container config',
        level: 'action',
        items: devcontainer.map((c) => ({ kind: 'change', text: c.path })),
        commands: [{ label: 'rebuild your dev container ("Dev Containers: Rebuild Container")', manual: true }],
      });
    }
    return findings;
  },
};
