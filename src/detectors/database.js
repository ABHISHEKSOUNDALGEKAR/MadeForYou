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
  { name: 'Hasura', re: /(^|\/)hasura\/migrations\/[^/]+\/\d+_[^/]+\/up\.sql$/, run: 'hasura migrate apply && hasura metadata apply', label: (p) => p.split('/').slice(-2)[0] },
  { name: 'Diesel', re: /(^|\/)migrations\/\d{4}-\d{2}-\d{2}-\d{6}_[^/]+\/up\.sql$/, run: 'diesel migration run', label: (p) => p.split('/').slice(-2)[0] },
  { name: 'Liquibase', re: /(^|\/)(db\/)?changelog\/[^/]+\.(sql|xml|ya?ml|json)$/, when: (ctx) => [...ctx.tree('to')].some((f) => /(^|\/)liquibase\.properties$|db\.changelog-master\.(xml|ya?ml|json)$/.test(f)), run: 'liquibase update' },
  { name: 'Atlas', re: /(^|\/)migrations\/\d{14}(_[^/]+)?\.sql$/, when: (ctx, p) => ctx.existsAt('to', joinPath(dirOf(p), 'atlas.sum')), run: 'atlas migrate apply --env local', manual: true },
  { name: 'dbmate', re: /(^|\/)db\/migrations\/\d{14}_[^/]+\.sql$/, run: 'dbmate up' },
  { name: 'SQLx', re: /(^|\/)migrations\/\d{14}_[^/]+?(\.up)?\.sql$/, when: (ctx) => ctx.existsAt('to', 'Cargo.toml'), run: 'sqlx migrate run' },
  { name: 'Phinx', re: /(^|\/)db\/migrations\/\d{14}_[^/]+\.php$/, run: 'vendor/bin/phinx migrate' },
  { name: 'Doctrine', re: /(^|\/)[Mm]igrations\/Version\d{14}\.php$/, run: 'php bin/console doctrine:migrations:migrate --no-interaction' },
  { name: 'Yii', re: /(^|\/)migrations\/m\d{6}_\d{6}_[^/]+\.php$/, run: 'php yii migrate --interactive=0' },
  { name: 'MikroORM', re: /(^|\/)migrations\/Migration\d{14}(_[^/]+)?\.(ts|js)$/, run: 'npx mikro-orm migration:up' },
  { name: 'migrate-mongo', re: /(^|\/)migrations\/\d{14}-[^/]+\.(js|cjs|mjs)$/, when: (ctx) => ['migrate-mongo-config.js', 'migrate-mongo-config.cjs'].some((f) => ctx.existsAt('to', f)), run: 'npx migrate-mongo up' },
  { name: 'goose', re: /(^|\/)migrations?\/\d{14}_[^/]+\.go$/, run: 'goose up', manual: true },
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
  {
    name: 'OpenAPI client',
    test: (p) => /(^|\/)(openapi|swagger)[\w.-]*\.(ya?ml|json)$/.test(p),
    run: (ctx) => {
      if (['orval.config.ts', 'orval.config.js', 'orval.config.mjs'].some((f) => ctx.existsAt('to', f))) return 'npx orval';
      if (ctx.existsAt('to', 'openapitools.json')) return 'npx @openapitools/openapi-generator-cli generate';
      if (['oapi-codegen.yaml', 'oapi-codegen.yml', 'cfg.yaml'].some((f) => ctx.existsAt('to', f))) return 'go generate ./...';
      return null;
    },
  },
  { name: 'gqlgen', test: (p) => /\.graphqls$/.test(p) || /(^|\/)gqlgen\.ya?ml$/.test(p), when: (ctx) => ['gqlgen.yml', 'gqlgen.yaml'].some((f) => ctx.existsAt('to', f)), run: 'go run github.com/99designs/gqlgen generate' },
  { name: 'Relay', test: (p) => /\.(graphql|graphqls)$/.test(p) || /(^|\/)relay\.config\.\w+$/.test(p), when: (ctx) => ['relay.config.js', 'relay.config.json', 'relay.config.ts', 'relay.config.mjs'].some((f) => ctx.existsAt('to', f)), run: 'npx relay-compiler' },
  { name: 'ent schema', test: (p) => /(^|\/)ent\/schema\/[^/]+\.go$/.test(p), run: 'go generate ./ent' },
  { name: 'go:generate directives', lines: ['*.go'], match: /^\s*\/\/go:generate\s/, run: 'go generate ./...' },
  { name: 'Dart build_runner', test: (p) => /\.dart$/.test(p) && !/\.(g|freezed|gr|config|mocks)\.dart$/.test(p), when: (ctx, hits) => /^\s+build_runner:/m.test(ctx.show('to', 'pubspec.yaml') || '') && hits.slice(0, 40).some((c) => /^part\s+['"][^'"]+\.(g|freezed|gr|config|mocks)\.dart['"]/m.test(ctx.show('to', c.path) || '')), run: 'dart run build_runner build --delete-conflicting-outputs' },
  { name: 'Flutter localizations', test: (p) => /\.arb$/.test(p) || /(^|\/)l10n\.yaml$/.test(p), when: (ctx) => ctx.existsAt('to', 'l10n.yaml'), run: 'flutter gen-l10n' },
  { name: 'XcodeGen project', test: (p) => /(^|\/)project\.ya?ml$/.test(p), when: (ctx) => /^targets:/m.test(ctx.show('to', 'project.yml') || ctx.show('to', 'project.yaml') || ''), run: 'xcodegen generate' },
  { name: 'Tuist project', test: (p) => /(^|\/)(Project|Workspace|Package|Tuist)\.swift$/.test(p) && !/(^|\/)Package\.swift$/.test(p) || /(^|\/)Tuist\//.test(p), when: (ctx) => ctx.existsAt('to', 'Tuist.swift') || ctx.existsAt('to', 'Tuist/Config.swift') || ctx.existsAt('to', 'Tuist/Package.swift'), run: 'tuist install && tuist generate' },
  { name: 'Astro content types', test: (p) => /(^|\/)src\/content(\/config|\.config)\.(ts|js|mjs)$/.test(p), run: 'npx astro sync' },
  { name: 'SvelteKit types', test: (p) => /(^|\/)svelte\.config\.(js|mjs|ts)$/.test(p), when: (ctx) => /@sveltejs\/kit/.test(ctx.show('to', 'package.json') || ''), run: 'npx svelte-kit sync' },
  { name: 'Nuxt types', test: (p) => /(^|\/)nuxt\.config\.(ts|js|mjs)$/.test(p), run: 'npx nuxi prepare' },
];

/** Seed data: worth knowing about, never run automatically. */
const SEEDS = [
  { re: /(^|\/)db\/seeds(\.rb|\/[^/]+\.rb)$/, run: 'bin/rails db:seed' },
  { re: /(^|\/)prisma\/seed\.(ts|js|mjs)$/, run: 'npx prisma db seed' },
  { re: /(^|\/)database\/seeders\/[^/]+\.php$/, run: 'php artisan db:seed' },
  { re: /(^|\/)priv\/repo\/seeds\.exs$/, run: 'mix run priv/repo/seeds.exs' },
  { re: /(^|\/)fixtures\/[^/]+\.(json|ya?ml)$/, when: (ctx) => ctx.existsAt('to', 'manage.py'), run: 'python manage.py loaddata <fixture>' },
  { re: /(^|\/)supabase\/seed\.sql$/, run: 'supabase db reset' },
];

export default {
  id: 'database',
  detect(ctx) {
    const findings = [];

    // New migrations, grouped by framework.
    const byFramework = new Map();
    const edited = [];
    for (const c of ctx.changes) {
      const fw = MIGRATION_FRAMEWORKS.find((f) => f.re.test(c.path) && (!f.when || f.when(ctx, c.path)));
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

    // Seed data.
    const seeds = [];
    for (const c of ctx.changes) {
      if (c.status === 'D') continue;
      const seed = SEEDS.find((sd) => sd.re.test(c.path) && (!sd.when || sd.when(ctx)));
      if (seed) seeds.push({ c, seed });
    }
    if (seeds.length) {
      findings.push({
        category: 'Database',
        title: 'seed data changed',
        summary: 're-seed if you want the new sample data',
        level: 'info',
        items: seeds.map(({ c }) => ({ kind: c.status === 'A' ? 'add' : 'change', text: c.path })),
        commands: [...new Set(seeds.map(({ seed }) => seed.run))].map((run) => ({ run, cwd: '.', manual: true, risk: 'database' })),
      });
    }

    // Generated code.
    for (const gen of GENERATORS) {
      let hits;
      if (gen.lines) {
        const added = ctx.addedLines(gen.lines).filter((l) => l.added && gen.match.test(l.text));
        hits = [...new Set(added.map((l) => l.file))].map((file) => ({ path: file, status: 'M' }));
      } else {
        hits = ctx.changes.filter((c) => gen.test(c.path) && !/(^|\/)node_modules\//.test(c.path));
      }
      if (!hits.length || (gen.when && !gen.when(ctx, hits))) continue;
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
