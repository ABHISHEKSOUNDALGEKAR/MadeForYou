const BREAKING = /^[a-z]+(\([^)]*\))?!:/i;
const BREAKING_BODY = /^BREAKING[ -]CHANGE:?\s*(.*)$/m;
const SECURITY = /\b(security (fix|patch|issue|update)|vulnerab\w*|CVE-\d{4}-\d+|GHSA-[\w-]+)\b/i;
const HEADS_UP = /\b(heads[- ]up|action required|please re-?run|run .* after pulling|requires? (a )?(re)?install)\b/i;

export default {
  id: 'commits',
  detect(ctx) {
    const items = [];
    for (const c of ctx.commits) {
      const short = c.sha.slice(0, 7);
      const body = c.body.match(BREAKING_BODY);
      if (BREAKING.test(c.subject) || body) {
        items.push({ kind: 'warn', text: c.subject, note: `${short} · ${c.author}${body && body[1] ? ` · ${body[1].slice(0, 80)}` : ''}`, warn: true, tag: 'breaking' });
      } else if (SECURITY.test(c.subject)) {
        items.push({ kind: 'warn', text: c.subject, note: `${short} · ${c.author}`, tag: 'security' });
      } else if (HEADS_UP.test(c.subject) || HEADS_UP.test(c.body)) {
        items.push({ kind: 'info', text: c.subject, note: `${short} · ${c.author}` });
      }
    }
    if (!items.length) return [];
    return [{ category: 'Heads-up', title: 'commits worth reading', level: 'warn', items, commands: [] }];
  },
};
