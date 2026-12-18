<div align="center">

# 🧭 catchup

### `git pull` tells you what changed. **catchup** tells you what to *do* about it.

A zero-config briefing for the moment you come back to a codebase: after a pull, a rebase, a branch switch or a week off.<br/>
New dependencies, env variables, database migrations, runtime versions, containers, breaking commits. One screen, one command to fix it all.

[![CI](https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou/actions/workflows/ci.yml/badge.svg)](https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou/actions/workflows/ci.yml)
![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![node](https://img.shields.io/badge/node-%E2%89%A518-blue)
![ecosystems](https://img.shields.io/badge/ecosystems-20%2B-purple)
[![license](https://img.shields.io/badge/license-MIT-black)](LICENSE)

<img src="docs/demo.svg" alt="catchup output after a week of teammates' changes" width="760"/>

</div>

---

## The problem

You pull. You run the app. It explodes.

```
Error: Cannot find module 'zod'
error: relation "Order" does not exist
TypeError: Cannot read properties of undefined (reading 'STRIPE_SECRET_KEY')
The engine "node" is incompatible with this module. Expected version ">=22".
```

Somewhere in the 47 commits you just pulled, a teammate added a package, a migration, an env variable and bumped Node. Each of them *did* mention it — in a PR description you never read, a Slack thread you missed, or nowhere at all.

So you spend 30 minutes doing archaeology with `git log`, or you run every install command you can think of and hope.

**catchup reads the history for you** and turns it into a checklist:

```bash
git pull
catchup          # what changed, and what you need to run
catchup --fix    # ...and run it
```

No config. No network calls. Nothing leaves your machine. It reads git and prints facts.

## Try it in 5 seconds

You need [Node.js](https://nodejs.org) 18 or newer and git. This builds a throwaway repo with a realistic week of teammates' changes and briefs you on it:

```bash
npx github:ABHISHEKSOUNDALGEKAR/MadeForYou demo
```

## Install

```bash
npm install -g github:ABHISHEKSOUNDALGEKAR/MadeForYou
```

That gives you three equivalent commands: `catchup`, `git catchup` (it works as a git subcommand) and `catchup-git`.

Then, in any repository:

```bash
catchup hook install   # brief me automatically after every pull, rebase and branch switch
```

## What it notices

| | What changed | What catchup tells you | What it can run |
|---|---|---|---|
| 📦 | **Dependencies** in 20+ package managers | Exactly which packages were added, removed, upgraded, with **major** bumps flagged | `npm/pnpm/yarn/bun install`, `poetry install`, `uv sync`, `cargo build`, `bundle install`, … |
| 🔑 | **`.env.example`** (and `.sample`, `.template`, …) | New keys, removed keys, changed defaults, and which ones are **missing from your own `.env`** | Appends the missing keys to your `.env` |
| 🕵️ | **Env vars used in code but documented nowhere** | `process.env.X`, `os.getenv("X")`, `os.Getenv`, `env::var`, `ENV["X"]`, `import.meta.env.X`, … added in the diff, and whether they're set on your machine | — |
| 🗄️ | **Database migrations** in 14 frameworks | Each new migration by name; a warning when an *existing* migration was edited | `prisma migrate dev`, `rails db:migrate`, `manage.py migrate`, `alembic upgrade head`, … |
| 🧰 | **Runtime versions** | `.nvmrc`, `.node-version`, `.python-version`, `.ruby-version`, `.tool-versions`, `mise.toml`, `rust-toolchain`, `engines`, `packageManager`, `go` directive, and a warning when *your* Node doesn't match | `mise install`, `asdf install`, `rustup show`, `corepack enable` |
| ⚙️ | **Code generation inputs** | Prisma schema, `.proto`, GraphQL + codegen, sqlc, OpenAPI | `prisma generate`, `buf generate`, `graphql-codegen`, `sqlc generate` |
| 🐳 | **Containers** | New/removed compose services, image upgrades (`postgres:16 → 17`), Dockerfile base images, dev containers | `docker compose up -d --build` |
| 🌿 | **Repository plumbing** | Submodules moved, new Git LFS patterns, pre-commit / lefthook / husky hooks | `git submodule update`, `git lfs pull`, `pre-commit install` |
| 📣 | **Commits worth reading** | Breaking changes (`feat!:`, `BREAKING CHANGE:`), security fixes and CVEs, "heads-up" commits | — |
| 🏃 | **New tasks** | New or changed `package.json` scripts, `make` targets, `just` recipes | — |
| 🛠️ | **Tooling** | tsconfig, linters, formatters, bundler config, CI pipelines | Reminds you to restart your dev server or language server |
| 📏 | **Your own rules** | Anything you describe in `.catchuprc.json` | Whatever you tell it to |

**Monorepos just work.** catchup finds the folder that owns each lockfile, so a change in `packages/web/package.json` of a pnpm workspace suggests `pnpm install` at the root, while `services/api/Gemfile.lock` suggests `(cd services/api && bundle install)`.

<details>
<summary><b>Every supported ecosystem</b></summary>

- **JavaScript / TypeScript:** npm, pnpm, Yarn, Bun (workspaces aware), Deno
- **Python:** pip (`requirements*.txt`), Poetry, uv, PDM, Pipenv, plain `pyproject.toml`/`setup.py`
- **Rust:** Cargo · **Go:** modules · **Ruby:** Bundler · **PHP:** Composer
- **Dart / Flutter:** pub · **Elixir:** Mix · **Swift:** SwiftPM, CocoaPods
- **JVM:** Maven, Gradle · **.NET:** NuGet / `dotnet restore` · **Infra:** Terraform lockfile
- **Migrations:** Prisma, Rails, Django, Alembic, Laravel, Entity Framework, Ecto, Supabase, Drizzle, Flyway, Sequelize, Knex, TypeORM, golang-migrate/goose, plain SQL folders
- **Version managers:** nvm, fnm, pyenv, rbenv, jenv, tfenv, asdf, mise, rustup, SDKMAN, Corepack

</details>

## Usage

```bash
catchup                          # since you last ran catchup here (or since HEAD last moved)
catchup --since "2 weeks ago"    # back from vacation
catchup --since monday
catchup v2.3.0                   # from a tag/branch/commit to HEAD
catchup main..release            # between any two revisions
catchup origin/main...my-branch  # what a branch adds (pull-request style)
```

| Option | |
|---|---|
| `-f, --fix` | Run the suggested steps. Shows the list and asks first. |
| `-y, --yes` | With `--fix`, don't ask. |
| `--dry-run` | With `--fix`, only show what would run. |
| `--json` | Machine-readable report, for your own tooling. |
| `--markdown` | Markdown, for PR comments, chat and CI summaries. |
| `-a, --all` | Show every item instead of the first few per section. |
| `-q, --quiet` | Print nothing when nothing needs doing. |
| `--exit-code` | Exit with `3` when there are steps to take. |
| `--no-save` | Don't remember this run as "caught up". |
| `--no-code-scan` | Skip scanning code for new environment variables. |
| `-C <dir>` | Run as if started in `<dir>`. |

### How "since last time" works

Every time catchup runs without an explicit range, it remembers where you were (in `.git/catchup/last-seen`, never committed). Next time, it briefs you on everything since then, no matter how many pulls, merges or rebases happened in between. With no memory yet, it uses `HEAD@{1}`: wherever your branch was before its last move.

It compares the **tree you had** with the **tree you have now**, so it's correct after merges, rebases, resets and branch switches alike.

### `--fix` is careful

- It always shows the full list and asks before running anything (unless you pass `--yes`).
- Steps that touch your local database are labelled.
- Things it can't do safely on its own (like `nvm install`, which is a shell function, or rebuilding a dev container) are listed as "run yourself" and never executed.
- If a step fails, it tells you and moves on to the next one.

## Automatic briefings after every pull

```bash
catchup hook install
```

This adds a small, clearly marked block to your `post-merge`, `post-checkout` and `post-rewrite` git hooks. It plays nicely with hooks you already have, and it can never block or fail a pull. Now:

```text
$ git pull
Updating 3f2a1c9..8b41d07
Fast-forward
 ...

 catchup  pull: 3f2a1c9 → 8b41d07

 DEPENDENCIES
 ● pnpm packages  1 added · 1 upgraded
     ↑ vite 5.4.2 → 6.0.1  major
     + @tanstack/react-query 5.62.0
     $ pnpm install

 DATABASE
 ● 1 new Prisma migration
     + 20261214120000_add_invoices
     $ npx prisma migrate dev
```

Quiet when there's nothing to do. Remove it any time with `catchup hook uninstall`.

## On pull requests: tell reviewers what merging will cost everyone

The same engine runs in CI and comments on pull requests with what teammates will need to do after the merge. The comment updates itself on every push, and disappears when the PR stops needing anything.

```yaml
# .github/workflows/catchup.yml
name: catchup
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  brief:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ABHISHEKSOUNDALGEKAR/MadeForYou@main
```

The comment looks like this:

> ### 🧭 catchup
> `9305b4f` → `0f74ccc` · 6 commits · 3 authors · 10 files changed
>
> **After pulling this, run:**
> ```sh
> npm install
> npx prisma migrate dev
> npx prisma generate
> docker compose up -d --build
> ```
> #### 🔑 Environment
> **.env.example**
> - ➕ `STRIPE_SECRET_KEY`
> - ➕ `REDIS_URL (example: redis://localhost:6379)`

| Input | Default | |
|---|---|---|
| `comment` | `true` | Post and keep updating one comment on the PR. |
| `only-when-actionable` | `true` | Skip the comment (and remove an old one) when nothing needs doing. |
| `base` / `head` | the PR's | Compare any two revisions. |

Outputs: `steps` (number of findings needing attention) and `report` (path to the markdown). The report is always added to the job summary, even for pull requests from forks.

Using GitLab, Bitbucket or something else? `catchup "$BASE...$HEAD" --markdown` prints the same report; post it however your CI likes.

## Team rules

Every project has its own "if you touch X, run Y". Teach catchup in `.catchuprc.json` at the repo root (or under a `"catchup"` key in `package.json`):

```json
{
  "rules": [
    {
      "name": "Regenerate the icon font",
      "files": ["assets/icons/**/*.svg"],
      "run": "npm run icons"
    },
    {
      "name": "Translations changed",
      "files": ["locales/**"],
      "message": "Restart the dev server to pick up new strings."
    },
    {
      "name": "Seed data changed",
      "files": ["db/seeds/**"],
      "run": "bin/rails db:seed:replant",
      "manual": true
    }
  ],
  "ignore": ["docs/**", "**/*.snap"],
  "disable": ["tooling"]
}
```

| Key | |
|---|---|
| `rules[].files` | Globs (`*`, `**`, `?`, `{a,b}`). A glob without `/` matches the file name anywhere. |
| `rules[].run` | A command or a list of commands. Run by `--fix` unless `manual` is `true`. |
| `rules[].cwd` | Folder to run in, relative to the repo root. |
| `rules[].message` | Extra text to show. |
| `rules[].category` | Section to show it under (default: "Project rules"). |
| `ignore` | Files catchup should pretend didn't change. |
| `disable` | Built-in checks to turn off: `runtime`, `node`, `ecosystems`, `env`, `database`, `containers`, `repository`, `commits`, `tooling`. |

## JSON output

`catchup --json` prints the full report: range, stats, every finding with its items and commands. Use it to build a Slack bot, a dashboard, an editor extension, or a "welcome back" message in your dev server.

```jsonc
{
  "from": "9305b4f…", "to": "0f74ccc…",
  "stats": { "commits": 6, "authors": ["Aisha", "Marco", "Priya"], "files": 10 },
  "findings": [
    {
      "category": "Database",
      "title": "1 new Prisma migration",
      "level": "action",
      "items": [{ "kind": "add", "text": "20260108093000_add_orders" }],
      "commands": [{ "run": "npx prisma migrate dev", "cwd": ".", "risk": "database" }]
    }
  ],
  "commands": [ { "run": "npm install", "cwd": ".", "display": "npm install" } ]
}
```

## How it compares

There are good tools that run a command when a file changes after a pull, like [git-pull-run](https://www.npmjs.com/package/git-pull-run), [if_changed](https://github.com/callumacrae/if_changed) and [fresko](https://github.com/qhello/fresko). They all start from rules you write yourself. catchup starts from knowledge:

| | catchup | "run X if Y changed" hooks |
|---|:---:|:---:|
| Works with zero config | ✅ | ❌ |
| Says *what* changed (packages, versions, keys, migrations) | ✅ | ❌ |
| Flags major upgrades and breaking commits | ✅ | ❌ |
| Finds env vars that code uses but nobody documented | ✅ | ❌ |
| Compares against *your* machine (your `.env`, your Node version) | ✅ | ❌ |
| Any range: last time, a date, a tag, a PR | ✅ | after pull only |
| PR comments in CI | ✅ | ❌ |
| Custom rules | ✅ | ✅ |
| Dependencies | **0** | varies |

## FAQ

**Does it send my code anywhere?** No. It makes no network requests at all. It runs `git` locally and reads files.

**Does it slow down `git pull`?** On a pull of a few dozen commits it takes well under a second. A year of history in a large Django project takes about 1.5 seconds.

**Will it break my existing git hooks?** No. It appends a marked block, leaves your content alone, and `catchup hook uninstall` removes only its own block. The hook ignores all errors, so it can never make a pull fail.

**Husky / lefthook own my hooks.** Install catchup globally, then add `catchup --hook=post-merge "$@"` to the `post-merge` hook in that tool. Do the same for `post-checkout` and `post-rewrite`.

**Windows?** The CLI is plain Node.js with no native code, and git hooks run through the shell that ships with Git for Windows. The test suite runs on Linux and macOS; Windows reports are very welcome.

**Can it be wrong?** It's heuristics over facts, so it can miss a custom setup or show something you don't care about. The `ignore`, `disable` and `rules` settings fix most of that. If a common setup is missing or misdetected, please [open an issue](https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou/issues) with a small example.

## How it works

1. Work out the two revisions to compare (remembered position, `HEAD@{1}`, date, range or hook arguments).
2. One `git diff --raw` gives every changed path, with renames and submodule modes.
3. Independent **detectors** (`src/detectors/`) each look at the paths they understand, read the before and after versions with `git show`, and parse them with small built-in parsers: lockfiles, dotenv, compose, `.tool-versions`, `go.mod`, Makefiles and more.
4. Findings are grouped, commands are de-duplicated, and the report is rendered for a terminal, markdown or JSON.

Adding a new ecosystem is usually one line in [`src/detectors/ecosystems.js`](src/detectors/ecosystems.js). See [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

- [ ] `catchup explain <file>`: who changed a config file and why, from commit messages
- [ ] More migration tools (Liquibase changelog parsing, Atlas, dbmate)
- [ ] Kubernetes / Helm values changes for local clusters
- [ ] VS Code extension that shows the briefing after a pull
- [ ] Team digest: `catchup --since "1 week ago" --markdown` posted to chat on a schedule

Ideas and pull requests are welcome.

## License

[MIT](LICENSE) © Abhishek Soundalgekar
