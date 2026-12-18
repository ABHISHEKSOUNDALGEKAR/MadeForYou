# Changelog

## 2.0.0

catchup now covers the moment *before* a pull, monorepos end to end, your editor, and 28 more package managers.

### New commands

- `catchup incoming [upstream]`: fetches and previews what `git pull` will bring, before anything on disk changes. Same briefing as after a pull, plus the files where your local commits or uncommitted edits overlap with upstream, and whether you need to stash first. `--no-fetch`, `--exit-code` (3 when commits are waiting), `--json`, `--markdown`.
- `catchup affected [range]`: which monorepo workspaces a change touches, plus every workspace that depends on them. Reads npm, Yarn and Bun workspaces, pnpm, Lerna, Nx, Cargo, `go.work`, uv, Gradle and Maven with no config. Defaults to your branch and uncommitted edits against the default branch. `--names`, `--paths`, `--json`, `--markdown`. Shared root files (lockfiles, `tsconfig.base.json`, `go.work`, …) affect everything; add your own with `affected.global`, skip files with `affected.ignore`.
- `catchup init [--hooks] [--ci] [--force]`: writes `.catchuprc.json`, optionally installs the git hooks and a pull request workflow, and reports the languages, migration tools and workspaces it found.
- `catchup completion bash | zsh | fish`: completion for commands, options and branch names.

### The briefing

- `--scope <workspace|folder>` (or `"scope"` in the config, or `CATCHUP_SCOPE`): only brief on your part of a monorepo. Shared root files still count. The header now lists which workspaces changed.
- **Your code**: files you have been working on that someone else changed, and who. Uses your git email, so it only appears on your machine. Turn off with `--no-yours` or `"disable": ["yours"]`.
- **Frameworks**: Playwright and Cypress upgrades that need new browsers, Electron upgrades that need native rebuilds, Prisma version bumps, Expo SDK upgrades and app config changes, new React Native native modules (`pod install`), new Terraform/OpenTofu modules and providers (`terraform init`), Rails encrypted credentials, stale Laravel caches, Python Playwright.
- **Editor**: new recommended VS Code extensions (with the `code --install-extension` command), debug configurations and tasks, JetBrains run configurations, shared settings for VS Code, JetBrains, Zed, Helix, Neovim, Emacs, Sublime and Fleet.
- **direnv**: a changed `.envrc` is flagged with `direnv allow` (after reading it).
- **CODEOWNERS** changes are listed.
- 28 more package managers: conda, Pixi, R (renv), Julia, sbt, Clojure CLI, Leiningen, Mill, Stack, Cabal, opam, Gleam, Elm, Rebar3, Zig, vcpkg, Conan, CMake presets, Bazel, Crystal shards, Nimble, Carthage, cpanm, LuaRocks, Helm, Ansible Galaxy, Nix, Devbox, plus OpenTofu lockfiles. Exact version changes for conda, renv, Julia, Gleam, Helm, shards and Carthage.
- 12 more migration tools: Hasura, Diesel, Liquibase, Atlas, dbmate, SQLx, Phinx, Doctrine, Yii, MikroORM, migrate-mongo, goose (Go migrations). Seed data changes for Rails, Prisma, Laravel, Ecto, Django fixtures and Supabase.
- More code generators: gqlgen, Relay, Orval, openapi-generator, oapi-codegen, ent, new `//go:generate` lines, Dart `build_runner`, Flutter l10n, XcodeGen, Tuist, Astro, SvelteKit, Nuxt.
- **Plugins**: list your own detectors (plain ES modules) under `"plugins"` in `.catchuprc.json`. A failing plugin is reported and skipped.

### The doctor

- Checks for 26 more tools, from conda, Julia and R to Zig, Bazel, Helm and the Supabase CLI.
- Recommended VS Code extensions that are not installed, with the command to install them.
- A direnv `.envrc` that was never allowed.
- Playwright browsers missing on this machine.

### GitHub Action

- `mode: affected`: outputs `workspaces` and `paths` as JSON arrays, ready for a job matrix. See `examples/affected-matrix.yml`.
- Examples now use `@v2`.

### Breaking changes

- The Action only runs the pull request report when `mode` is `pr` (the default). Unknown modes used to fall back to it.
- JSON reports have new fields (`stats.workspaces`, `stats.workspaceCount`, `stats.scope`, `incoming`) and new categories (`Frameworks`, `Your code`, `Editor`). Tools that match on an exact list of categories should add them.

## 1.1.0

catchup becomes a suite: three commands for every way you come back to a codebase.

- `catchup doctor`: checks this machine against the project with zero config. Runtimes (Node.js, Python, Ruby, Go, Rust, Java, Bun, Deno, Terraform) against their pins and ranges, the tools the project uses, whether dependencies are installed from the current lockfile, `.env` files against their templates, submodules, Git LFS, git hook managers, Docker and compose services, and ports already taken.
- `catchup doctor --fix` and `catchup setup`: fix what can be fixed safely, then check again. Exits 1 while something is broken.
- Team checks for the doctor in `.catchuprc.json` (`doctor: [{ name, check, fix }]`).
- `catchup digest`: releases, breaking changes, new features, fixes, who worked on what, where the code changed, renames and new folders, followed by the usual briefing. Terminal, markdown and JSON.
- Short durations everywhere: `catchup 2w`, `catchup digest 3d`, `--since 1m`.
- GitHub Action `mode: digest` for a scheduled team digest, optionally posted as an issue.
- `catchup demo digest` and `catchup demo doctor`.

## 1.0.0

First release.

- Zero-config briefing of what changed between two points in history, and what to run.
- Dependencies for 20+ package managers, with exact version changes and major bumps flagged.
- `.env` templates compared with your own `.env`; new env vars read by code but documented nowhere.
- New and edited database migrations for 14 frameworks.
- Runtime version pins, code generation inputs, containers, submodules, Git LFS, git hook managers.
- Breaking, security and heads-up commits.
- `--fix` to run the suggested steps, `--json` and `--markdown` output.
- `catchup hook install` for automatic briefings after pulls, rebases and branch switches.
- GitHub Action that comments on pull requests.
- Team rules in `.catchuprc.json`.
