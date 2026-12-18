import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * Build a small throwaway repository with a realistic week of teammate changes,
 * so anyone can see what catchup does in five seconds.
 */
export function buildDemoRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-demo-'));
  let day = 0;
  const git = (args, author = 'You') => {
    const date = new Date(Date.UTC(2026, 0, 5 + day, 10, 0, 0)).toISOString();
    const res = spawnSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: author,
        GIT_AUTHOR_EMAIL: `${author.toLowerCase().replace(/\W+/g, '.')}@example.com`,
        GIT_COMMITTER_NAME: author,
        GIT_COMMITTER_EMAIL: `${author.toLowerCase().replace(/\W+/g, '.')}@example.com`,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
        GIT_CONFIG_NOSYSTEM: '1',
        HOME: dir,
      },
    });
    if (res.status !== 0) throw new Error(res.stderr);
    return res.stdout;
  };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
  const commit = (author, message) => {
    git(['add', '-A'], author);
    git(['commit', '-q', '--no-verify', '-m', message], author);
    day += 1;
  };

  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'you@example.com']);
  const pkg = {
    name: 'acme-shop',
    private: true,
    scripts: { dev: 'next dev', build: 'next build', test: 'vitest' },
    dependencies: { next: '15.1.0', react: '18.3.1', 'react-dom': '18.3.1', moment: '2.30.1', '@prisma/client': '5.22.0' },
    devDependencies: { prisma: '5.22.0', typescript: '5.6.3', '@playwright/test': '1.48.0' },
  };
  write('package.json', json(pkg));
  write('package-lock.json', json({ name: 'acme-shop', lockfileVersion: 3, packages: {} }));
  write('.nvmrc', '20\n');
  write('.env.example', 'DATABASE_URL=postgres://localhost:5432/shop\nNEXT_PUBLIC_SITE_URL=http://localhost:3000\n');
  write('.gitignore', '.env\nnode_modules\n');
  write('prisma/schema.prisma', 'model User {\n  id    Int    @id @default(autoincrement())\n  email String @unique\n}\n');
  write('prisma/migrations/20260101000000_init/migration.sql', 'CREATE TABLE "User" (id SERIAL PRIMARY KEY, email TEXT UNIQUE);\n');
  write('docker-compose.yml', 'services:\n  db:\n    image: postgres:16\n    ports:\n      - "5432:5432"\n');
  write('src/app.ts', 'export const site = process.env.NEXT_PUBLIC_SITE_URL;\n');
  write('Makefile', 'dev:\n\tnpm run dev\n');
  write('.vscode/extensions.json', json({ recommendations: ['dbaeumer.vscode-eslint'] }));
  write('src/cart.ts', 'export const total = (items: number[]) => items.reduce((a, b) => a + b, 0);\n');
  commit('You', 'chore: initial shop');
  const start = git(['rev-parse', 'HEAD']).trim();
  write('.env', 'DATABASE_URL=postgres://localhost:5432/shop\nNEXT_PUBLIC_SITE_URL=http://localhost:3000\n');

  // ---- a week of teammates' work ----
  pkg.dependencies.react = '19.0.0';
  pkg.dependencies['react-dom'] = '19.0.0';
  pkg.dependencies.next = '15.2.1';
  pkg.devDependencies['@playwright/test'] = '1.49.1';
  write('package.json', json(pkg));
  commit('Priya', 'chore(deps): upgrade to React 19');

  delete pkg.dependencies.moment;
  pkg.dependencies['date-fns'] = '4.1.0';
  pkg.dependencies.zod = '3.24.1';
  pkg.scripts['db:seed'] = 'tsx prisma/seed.ts';
  write('package.json', json(pkg));
  write('package-lock.json', json({ name: 'acme-shop', lockfileVersion: 3, packages: { 'node_modules/zod': { version: '3.24.1' } } }));
  commit('Marco', 'fix: wrong delivery dates across time zones (moment → date-fns), validate input with zod');

  write('.env.example', 'DATABASE_URL=postgres://localhost:5432/shop\nNEXT_PUBLIC_SITE_URL=http://localhost:3000\nSTRIPE_SECRET_KEY=\nREDIS_URL=redis://localhost:6379\n');
  write('src/cart.ts', 'export const total = (items: number[], tax = 0) => items.reduce((a, b) => a + b, 0) * (1 + tax);\n');
  write('src/payments.ts', 'const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);\nconst webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;\n');
  write('prisma/schema.prisma', 'model User {\n  id    Int    @id @default(autoincrement())\n  email String @unique\n  orders Order[]\n}\n\nmodel Order {\n  id     Int  @id @default(autoincrement())\n  userId Int\n  user   User @relation(fields: [userId], references: [id])\n}\n');
  write('prisma/migrations/20260108093000_add_orders/migration.sql', 'CREATE TABLE "Order" (id SERIAL PRIMARY KEY, "userId" INT REFERENCES "User"(id));\n');
  commit('Aisha', 'feat(checkout): Stripe payments and orders table');
  git(['tag', 'v1.4.0'], 'Aisha');

  write('docker-compose.yml', 'services:\n  db:\n    image: postgres:17\n    ports:\n      - "5432:5432"\n  redis:\n    image: redis:7-alpine\n    ports:\n      - "6379:6379"\n');
  write('.nvmrc', '22\n');
  commit('Marco', 'chore: Node 22, Postgres 17, add Redis for sessions');

  write('src/api/v2.ts', 'export {};\n');
  commit('Priya', 'feat(api)!: remove the v1 REST endpoints');

  write('Makefile', 'dev:\n\tnpm run dev\n\nseed:\n\tnpm run db:seed\n');
  write('.vscode/extensions.json', json({ recommendations: ['dbaeumer.vscode-eslint', 'prisma.prisma'] }));
  commit('Aisha', 'feat(db): `make seed` fills a fresh database with demo products');

  return { dir, start };
}
