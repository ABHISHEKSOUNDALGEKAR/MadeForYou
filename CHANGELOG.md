# Changelog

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
