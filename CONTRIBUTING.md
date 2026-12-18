# Contributing to catchup

Thanks for helping. catchup gets better with every ecosystem, framework and odd setup it learns about.

## Getting started

```bash
git clone https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou.git catchup
cd catchup
npm test                    # no install step: there are no dependencies
node bin/catchup.js demo    # see it run
npm link                    # optional: use your local copy as `catchup` everywhere
```

You need Node.js 18+ and git.

## How the code is laid out

```
bin/catchup.js            entry point
src/cli.js                argument parsing and commands
src/range.js              which two revisions to compare
src/git.js                small wrapper around the git CLI
src/analyze.js            runs the detectors and builds the report
src/doctor.js             catchup doctor: checks this machine against the project
src/digest.js             catchup digest: releases, highlights, people and areas
src/incoming.js           catchup incoming: preview a pull and spot likely conflicts
src/workspaces.js         monorepo workspaces, their dependency graph, and catchup affected
src/init.js               catchup init
src/completion.js         shell completion scripts
src/plugins.js            loads project detectors listed in the config
src/semver.js             small semver range matching for pins and engines
src/detectors/*.js        one file per area: node, ecosystems, env, runtime, database, frameworks, editor, yours, ...
src/parsers.js            dependency-free parsers for lockfiles and config formats
src/render.js             terminal, markdown and JSON output
src/fix.js                runs the suggested steps
src/hooks.js              git hook install/uninstall
test/                     node:test suites that build real throwaway git repos
```

## Adding a package manager

Most of the time it's one entry in `ECOSYSTEMS` in `src/detectors/ecosystems.js`:

```js
{ name: 'Foo', files: ['foo.lock', 'foo.json'], lock: 'foo.lock', parse: parseFooLock, run: 'foo install' },
```

Add a parser to `src/parsers.js` that returns `{ packageName: version }`, and a test in `test/parsers.test.js`.

## Adding a migration framework

Add a line to `MIGRATION_FRAMEWORKS` in `src/detectors/database.js`, above any more general pattern it could be confused with, and a case to the "migration frameworks are recognized" test. When the folder layout alone is ambiguous, add a `when: (ctx, path) => …` check (for example, a config file that only that tool uses).

## Adding a workspace tool

Add a reader to `src/workspaces.js` that returns `{ name, dir, tool, rawDeps }` for each workspace, call it from `detectWorkspaces`, and add a case to the "workspaces" test in `test/v2.test.js`.

## Adding a detector

A detector is `{ id, detect(ctx) }` returning a list of findings:

```js
{
  category: 'Database',             // section heading
  title: '1 new Prisma migration',
  level: 'action' | 'warn' | 'info',
  items: [{ kind: 'add' | 'remove' | 'up' | 'down' | 'change' | 'warn' | 'info', text, note }],
  commands: [{ run: 'npx prisma migrate dev', cwd: '.', manual: false }],
}
```

`ctx` gives you `changes`, `commits`, `show(side, file)`, `existsAt(side, file)`, `tree(side)`, `readLocal(file)` and `addedLines(pathspecs)`. Register it in `src/analyze.js`.

## Ground rules

- **No runtime dependencies.** catchup should install in a blink and be safe to drop into any project.
- **No network access.** Everything comes from git and the working tree.
- **Never run anything without asking**, unless the user passed `--yes`.
- **Hooks must never break a pull.** Errors in hook mode are swallowed.
- Keep the output short. If a section could be long, it's truncated unless `--all` is passed.
