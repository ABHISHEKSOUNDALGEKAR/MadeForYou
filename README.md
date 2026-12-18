<div align="center">

# 🧭 catchup

### `git pull` tells you what changed. **catchup** tells you what to *do* about it.

A zero-config toolkit for every moment you come back to a codebase: after a pull, on a fresh clone, or after two weeks off.<br/>
New dependencies, env variables, database migrations, runtime versions, containers, breaking commits, and whether *your machine* is actually ready. One screen, one command to fix it all.

[![CI](https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou/actions/workflows/ci.yml/badge.svg)](https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou/actions/workflows/ci.yml)
![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![node](https://img.shields.io/badge/node-%E2%89%A518-blue)
![ecosystems](https://img.shields.io/badge/ecosystems-20%2B-purple)
[![license](https://img.shields.io/badge/license-MIT-black)](LICENSE)

<img src="docs/demo.svg" alt="catchup output after a week of teammates' changes" width="760"/>

</div>

---

## Three commands, one question: *what do I need to know right now?*

| When | Run | You get |
|---|---|---|
| **You just pulled** | `catchup` | What changed that affects your machine, and the exact commands to run. |
| **You just cloned, or "it works on my machine"** | `catchup doctor` | Every runtime, tool, package, env key, hook and service the project needs, checked against what you actually have. |
| **You were away** | `catchup digest 2w` | What shipped, what got fixed, which releases went out, who worked where, and then what to run. |

Add `--fix` to the first two and catchup runs the fixes for you. `catchup setup` is the one-liner for a fresh clone.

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

And when it's not about what changed, but about *your machine*:

```bash
catchup doctor   # ✖ Node.js 18.19.0  .nvmrc wants 22   ✖ .env  2 keys missing   ▲ port 5432 already in use
```

No config. No network calls. Nothing leaves your machine. It reads git and prints facts.

## Try it in 5 seconds

You need [Node.js](https://nodejs.org) 18 or newer and git. This builds a throwaway repo with a realistic week of teammates' changes and briefs you on it:

```bash
npx github:ABHISHEKSOUNDALGEKAR/MadeForYou demo          # the after-pull briefing
npx github:ABHISHEKSOUNDALGEKAR/MadeForYou demo digest   # the "while you were away" story
npx github:ABHISHEKSOUNDALGEKAR/MadeForYou demo doctor   # is this machine ready?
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
catchup --since "2 weeks ago"    # back from vacation (or simply: catchup 2w)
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

## `catchup doctor`: is this machine ready for this project?

The briefing tells you what *changed*. The doctor checks where you *are*. It reads the project, works out everything it needs, and checks each thing against your machine. No config.

<div align="center"><img src="docs/demo-doctor.svg" alt="catchup doctor output" width="700"/></div>

```bash
catchup doctor          # check everything
catchup doctor --fix    # check, fix what can be fixed safely, then check again
catchup setup           # the same as doctor --fix: the one command for a fresh clone
catchup doctor -q       # only show problems
catchup doctor && npm run dev   # exits 1 when something is broken
```

| | What it checks | How it knows | What it can fix |
|---|---|---|---|
| 🧰 | **Runtimes**: Node.js, Python, Ruby, Go, Rust, Java, Bun, Deno, Terraform | `.nvmrc`, `.node-version`, `engines`, `volta`, `.python-version`, `requires-python`, `.ruby-version`, `Gemfile`, `go.mod`, `rust-toolchain`, `.java-version`, `.sdkmanrc`, `.tool-versions`, `mise.toml`, … matched with real semver ranges | `mise install`, `asdf install`, `uv python install`, `pyenv install`, `rbenv install`, `rustup show`, `volta install` |
| 🔧 | **Tools** the project uses | pnpm, Yarn, Bundler, Composer, Poetry, uv, PDM, Pipenv, Cargo, .NET, Maven, Gradle, Flutter, Dart, Elixir, Swift, CocoaPods, make, just, Task, Docker, mise, asdf, direnv, Nix, devbox, pre-commit. Plus whether your pnpm/Yarn matches `packageManager` | `corepack enable pnpm`, `gem install bundler`, … |
| 📦 | **Dependencies installed, and from the current lockfile** | Every direct dependency present in `node_modules` at a version its range accepts; lockfile newer than your last install; Python virtualenv; `bundle check`; Composer `vendor/`; Dart, Elixir; CocoaPods `Manifest.lock` | `npm/pnpm/yarn/bun install`, `uv sync`, `bundle install`, `pod install`, … |
| 🔑 | **Env files** | Each `.env.example` (and friends) against your `.env`: missing file, missing keys, keys left empty | Copies the template, or appends the missing keys |
| 🌿 | **Repository** | Submodules not checked out or at the wrong commit, Git LFS files still placeholders, husky / lefthook / pre-commit configured but not active in your clone, how far behind upstream you are | `git submodule update --init`, `git lfs pull`, `pre-commit install`, … |
| 🐳 | **Services** | Docker running, every compose service up, and ports the project needs (`PORT=3000`, `5432:5432`) already taken by something else | `docker compose up -d` |
| 📏 | **Your own checks** | Any command you add to `.catchuprc.json` | Whatever you tell it to |

The doctor never installs a language or touches your shell setup on its own: those steps are shown as "run yourself". It makes no network requests; it only asks your tools for their versions.

## `catchup digest`: what happened while you were away

Back from two weeks off? Switching back to a project after a month? The digest tells the *story*, then the briefing tells you what to run.

<div align="center"><img src="docs/demo-digest.svg" alt="catchup digest output" width="760"/></div>

```bash
catchup digest              # since you last caught up here (or the past week)
catchup digest 2w           # the past two weeks (also: 3d, 1m, "since monday" via --since)
catchup digest v2.0.0       # everything since a release
catchup digest 2w --markdown > weekly.md   # for chat, a wiki, or a team update
```

- **Releases** tagged in the range.
- **Breaking** changes first, then **New**, **Fixed**, **Faster** and **Removed**, read from conventional commits (`feat(api): …`) and plain English ("Add …", "Fix …") alike.
- **Who worked on what**: each person's commits and the areas they touched, with bots kept out of the way.
- **Where**: which parts of the codebase changed most, with lines added and removed.
- **Files**: new and removed folders, renames, and the busiest files.
- Then the full **after-pull briefing**: dependencies, env, migrations and the commands to run.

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

### A weekly digest for the whole team

The same action writes the digest on a schedule, into the job summary and, if you like, as an issue everyone can read:

```yaml
# .github/workflows/weekly-digest.yml
name: weekly digest
on:
  schedule:
    - cron: '0 9 * * MON'
  workflow_dispatch:
permissions:
  contents: read
  issues: write
jobs:
  digest:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ABHISHEKSOUNDALGEKAR/MadeForYou@main
        with:
          mode: digest
          since: 1 week ago
          create-issue: true
```

| Input | Default | |
|---|---|---|
| `mode` | `pr` | `digest` writes a digest instead of a PR comment. |
| `since` | `1 week ago` | How far back the digest looks (`2w`, `30d`, …). |
| `create-issue` | `false` | Also open an issue with the digest. |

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
  "doctor": [
    {
      "name": "Local HTTPS certificates exist",
      "check": "test -f certs/localhost.pem",
      "fix": "npm run certs"
    },
    {
      "name": "Logged in to the private registry",
      "check": "npm whoami --registry https://npm.acme.dev",
      "hint": "Run `npm login --registry https://npm.acme.dev`",
      "level": "warn"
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
| `doctor[].check` | A command that exits `0` when all is well. Runs in the repo root, with a 15 second timeout (`timeout` to change it). |
| `doctor[].fix` | A command `catchup doctor --fix` runs when the check fails (`manual: true` to only show it). |
| `doctor[].hint` / `message` | What to tell people when it fails. `level: "warn"` makes it a warning instead of a problem. |
| `doctorDisable` | Doctor sections to turn off: `runtime`, `tools`, `dependencies`, `environment`, `repository`, `services`, `custom`. |

## JSON output

`catchup --json`, `catchup doctor --json` and `catchup digest --json` all print machine-readable reports. `catchup --json` prints the full briefing: range, stats, every finding with its items and commands. Use it to build a Slack bot, a dashboard, an editor extension, or a "welcome back" message in your dev server.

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
| Checks a fresh clone end to end (`catchup doctor`) | ✅ | ❌ |
| Tells the story of a stretch of history (`catchup digest`) | ✅ | ❌ |
| Any range: last time, a date, a tag, a PR | ✅ | after pull only |
| PR comments in CI | ✅ | ❌ |
| Custom rules | ✅ | ✅ |
| Dependencies | **0** | varies |

## FAQ

**Does it send my code anywhere?** No. It makes no network requests at all. It runs `git` locally and reads files. `catchup doctor` also asks your installed tools for their versions (`node --version`, `docker info`, …) and checks local ports on `127.0.0.1`.

**How is `doctor` different from a `make doctor` script?** It needs no script. It reads the files your project already has (pins, lockfiles, templates, compose files, hook configs) and works out the checks itself. Teams can still add their own on top in `.catchuprc.json`.

**Does it slow down `git pull`?** On a pull of a few dozen commits it takes well under a second. A year of history in a large Django project takes about 1.5 seconds.

**Will it break my existing git hooks?** No. It appends a marked block, leaves your content alone, and `catchup hook uninstall` removes only its own block. The hook ignores all errors, so it can never make a pull fail.

**Husky / lefthook own my hooks.** Install catchup globally, then add `catchup --hook=post-merge "$@"` to the `post-merge` hook in that tool. Do the same for `post-checkout` and `post-rewrite`.

**Windows?** The CLI is plain Node.js with no native code, and git hooks run through the shell that ships with Git for Windows. The test suite runs on Linux and macOS; Windows reports are very welcome.

**Can it be wrong?** It's heuristics over facts, so it can miss a custom setup or show something you don't care about. The `ignore`, `disable` and `rules` settings fix most of that. If a common setup is missing or misdetected, please [open an issue](https://github.com/ABHISHEKSOUNDALGEKAR/MadeForYou/issues) with a small example.

## How it works

**The briefing (`catchup`)**

1. Work out the two revisions to compare (remembered position, `HEAD@{1}`, date, range or hook arguments).
2. One `git diff --raw` gives every changed path, with renames and submodule modes.
3. Independent **detectors** (`src/detectors/`) each look at the paths they understand, read the before and after versions with `git show`, and parse them with small built-in parsers: lockfiles, dotenv, compose, `.tool-versions`, `go.mod`, Makefiles and more.
4. Findings are grouped, commands are de-duplicated, and the report is rendered for a terminal, markdown or JSON.

**The doctor** (`src/doctor.js`) lists the project's files with `git ls-files`, decides which runtimes, tools, installs, env files, hooks and services apply, and runs one small check for each. Version ranges are matched by a tiny built-in semver reader (`src/semver.js`).

**The digest** (`src/digest.js`) reads one `git log --name-only`, one `git diff --numstat` and the tags in range, then groups commits like release notes.

Adding a new ecosystem is usually one line in [`src/detectors/ecosystems.js`](src/detectors/ecosystems.js). See [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

- [x] `catchup doctor` and `catchup setup`: check and fix a machine against the project
- [x] `catchup digest`: the story of what happened while you were away
- [x] Weekly team digest from the GitHub Action
- [ ] `catchup doctor`: pending database migrations, using each framework's own status command
- [ ] `catchup explain <file>`: who changed a config file and why, from commit messages
- [ ] More migration tools (Liquibase changelog parsing, Atlas, dbmate)
- [ ] Kubernetes / Helm values changes for local clusters
- [ ] VS Code extension that shows the briefing after a pull

Ideas and pull requests are welcome.

## License

[MIT](LICENSE) © Abhishek Soundalgekar
