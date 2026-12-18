import { matchesAny } from '../util.js';

/**
 * Team-specific rules from .catchuprc.json (or the "catchup" key of package.json):
 *
 * { "rules": [ { "name": "Regenerate icons", "files": ["assets/icons/**"], "run": "npm run icons", "message": "..." } ] }
 */
export default {
  id: 'custom',
  detect(ctx) {
    const rules = (ctx.config && ctx.config.rules) || [];
    const findings = [];
    for (const rule of rules) {
      if (!rule || !rule.files) continue;
      const globs = Array.isArray(rule.files) ? rule.files : [rule.files];
      const hits = ctx.changes.filter((c) => matchesAny(c.path, globs) || matchesAny(c.oldPath, globs));
      if (!hits.length) continue;
      const items = rule.message ? [{ kind: 'info', text: rule.message }] : [];
      for (const c of hits.slice(0, 8)) items.push({ kind: c.status === 'A' ? 'add' : c.status === 'D' ? 'remove' : 'change', text: c.path });
      if (hits.length > 8) items.push({ kind: 'info', text: `…and ${hits.length - 8} more files` });
      const runs = rule.run ? (Array.isArray(rule.run) ? rule.run : [rule.run]) : [];
      findings.push({
        category: rule.category || 'Project rules',
        title: rule.name || globs.join(', '),
        level: runs.length ? 'action' : rule.level || 'info',
        items,
        commands: runs.map((run) => ({ run, cwd: rule.cwd || '.', manual: !!rule.manual })),
        noTruncate: true,
      });
    }
    return findings;
  },
};
