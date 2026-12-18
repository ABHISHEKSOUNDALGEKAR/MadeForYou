import { baseOf, joinPath, dirOf } from '../util.js';

/**
 * Migration frameworks, most specific first. The first pattern that matches a new file wins.
 * `label` turns a migration path into a short, readable name.
 */
export const MIGRATION_FRAMEWORKS = [
  { name: 'Prisma', re: /(^|\/)prisma\/migrations\/([^/]+)\/migration\.sql$/, run: 'npx prisma migrate dev', label: (p) => p.split('/').slice(-2)[0] },
  { name: 'Rails', re: /(^|\/)db\/migrate\/[^/]+\.rb$/, run: 'bin/rails db:migrate' },
  { name: 'Alembic', re: /(^|\/)(alembic|migrations)\/versions\/[^/]+\.py$/, run: 'alembic upgrade head' },
  { name: 'Django', re: /(^|\/)migrations\/\d{4}_[^/]+\.py$/, run: 'python manage.py migrate', root: 'manage.py' },
  { name: 'Laravel', re: /(^|\/)database\/migrations\/[^/]+\.php$/, run: 'php artisan migrate' },
  { name: 'Entity Framework', re: /(^|\/)Migrations\/\d{14}_(?!.*\.Designer\.cs$)[^/]+\.cs$/, run: 'dotnet ef database update' },
  { name: 'Ecto', re: /(^|\/)priv\/repo\/migrations\/[^/]+\.exs$/, run: 'mix ecto.migrate' },
  { name: 'Supabase', re: /(^|\/)supabase\/migrations\/[^/]+\.sql$/, run: 'supabase migration up' },
  { name: 'Drizzle', re: /(^|\/)drizzle\/(migrations\/)?\d{4}_[^/]+\.sql$/, run: 'npx drizzle-kit migrate' },
  { name: 'Flyway', re: /(^|\/)V\d+(?:[._]\d+)*__[^/]+\.sql$/, run: 'flyway migrate' },
  { name: 'Sequelize', re: /(^|\/)migrations\/\d{14}-[^/]+\.(js|cjs|ts)$/, run: 'npx sequelize-cli db:migrate' },
  { name: 'Knex', re: /(^|\/)migrations\/\d{14}_[^/]+\.(js|cjs|mjs|ts)$/, run: 'npx knex migrate:latest' },
  { name: 'TypeORM', re: /(^|\/)migrations?\/\d{13}-[^/]+\.ts$/, run: 'npx typeorm migration:run -d <your-data-source>', manual: true },
  { name: 'golang-migrate / goose', re: /(^|\/)migrations?\/\d+_[^/]+\.(up\.)?sql$/, run: null },
  { name: 'SQL', re: /(^|\/)(migrations?|migrate|db\/changelog)\/[^/]+\.(sql|xml|ya?ml)$/, run: null },
];

const labelOf = (fw, p) => {
  if (fw.label) return fw.label(p);
  const name = baseOf(p).replace(/\.(rb|py|php|sql|cs|exs|js|cjs|mjs|ts|xml|ya?ml)$/, '');
  // Django apps each have their own migrations folder: prefix the app name.
  if (fw.name === 'Django') {
    const parts = p.split('/');
    const app = parts[parts.length - 3];
    return app ? `${app}/${name}` : name;
  }
  return name;
};

/** Find the folder that holds the framework's entrypoint (e.g. manage.py), walking up from the migration. */
function rootFor(ctx, fw, file) {
  if (!fw.root) return '.';
  let d = dirOf(file);
  for (;;) {
    if (ctx.existsAt('to', joinPath(d, fw.root))) return d;
    if (d === '.') return '.';
    d = dirOf(d);
  }
}

/** Code generators whose inputs changed. */
const GENERATORS = [
  { name: 'Prisma client', test: (p) => /(^|\/)schema\.prisma$/.test(p) || /(^|\/)prisma\/schema\/[^/]+\.prisma$/.test(p), run: 'npx prisma generate' },
  { name: 'Protocol Buffers', test: (p) => p.endsWith('.proto'), run: (ctx) => (ctx.existsAt('to', 'buf.gen.yaml') ? 'buf generate' : null) },
  { name: 'GraphQL codegen', test: (p) => /\.(graphql|gql)$/.test(p), when: (ctx) => ['codegen.ts', 'codegen.yml', 'codegen.yaml', 'codegen.json', '.graphqlrc.yml'].some((f) => ctx.existsAt('to', f)), run: 'npx graphql-codegen' },
  { name: 'sqlc', test: (p) => /\.sql$/.test(p) || /(^|\/)sqlc\.ya?ml$/.test(p), when: (ctx) => ['sqlc.yaml', 'sqlc.yml', 'sqlc.json'].some((f) => ctx.existsAt('to', f)), run: 'sqlc generate' },
  { name: 'OpenAPI spec', test: (p) => /(^|\/)(openapi|swagger)\.(ya?ml|json)$/.test(p), run: null },
];

export default {
  id: 'database',
  detect(ctx) {
    const findings = [];

    // New migrations, grouped by framework.
    const byFramework = new Map();
    const edited = [];
    for (const c of ctx.changes) {
      const fw = MIGRATION_FRAMEWORKS.find((f) => f.re.test(c.path));
      if (!fw) continue;
      if (c.status === 'A' || c.status === 'C' || (c.status === 'R' && c.oldPath !== c.path)) {
        if (!byFramework.has(fw)) byFramework.set(fw, []);
        byFramework.get(fw).push(c.path);
      } else if (c.status === 'M') {
        edited.push({ fw, path: c.path });
      }
    }
    for (const [fw, files] of byFramework) {
      files.sort();
      findings.push({
        category: 'Database',
        title: `${files.length} new ${fw.name} migration${files.length === 1 ? '' : 's'}`,
        level: 'action',
        items: files.map((p) => ({ kind: 'add', text: labelOf(fw, p) })),
        commands: fw.run ? [{ run: fw.run, cwd: rootFor(ctx, fw, files[0]), manual: fw.manual, risk: 'database' }] : [{ label: 'apply the new migrations with your migration tool', manual: true }],
      });
    }
    if (edited.length) {
      findings.push({
        category: 'Database',
        title: `${edited.length} existing migration${edited.length === 1 ? ' was' : 's were'} edited`,
        summary: 'if you already applied them, your dev database may need a reset',
        level: 'warn',
        items: edited.map(({ fw, path }) => ({ kind: 'change', text: labelOf(fw, path) })),
        commands: [],
      });
    }

    // Generated code.
    for (const gen of GENERATORS) {
      const hits = ctx.changes.filter((c) => gen.test(c.path) && !/(^|\/)node_modules\//.test(c.path));
      if (!hits.length || (gen.when && !gen.when(ctx))) continue;
      const run = typeof gen.run === 'function' ? gen.run(ctx) : gen.run;
      findings.push({
        category: 'Code generation',
        title: `${gen.name} inputs changed`,
        level: run ? 'action' : 'info',
        items: hits.slice(0, 50).map((c) => ({ kind: c.status === 'A' ? 'add' : c.status === 'D' ? 'remove' : 'change', text: c.path })),
        commands: run ? [{ run, cwd: '.' }] : [],
      });
    }
    return findings;
  },
};
