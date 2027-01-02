---
description: Use when adding, renaming, or removing an item or its `items/catalog.json` entry, changing the loadout configuration, or editing the engine in `bin/`, `lib/`, or `test/`.
---

# Loadout engine

## Current State
Loadout is a zero-dependency Node (>= 22) command that deploys copies of the items in `items/` to the home folder and to declared projects, for Claude Code, OpenCode, and Vibe. It never commits or pushes. What each tool receives and how it behaves: `docs/ai/tool-adapters.md`.

Run `node bin/loadout.mjs` without arguments for the commands and options.

## Relevant Files
- `items/catalog.json` — one entry per item, keyed `type:name`.
- `loadout.config.json` — committed: source name, bundles, team projects. `check` refuses absolute paths in it.
- `loadout.local.json` — git-ignored, per machine: global selection, `everywhere`, project paths, personal projects. Model: `loadout.local.example.json`.
- `bin/loadout.mjs` — argument parsing; `lib/commands.mjs` — one function per command.
- `lib/catalog.mjs`, `lib/config.mjs` — loading and validation; `lib/resolve.mjs` — bundles and requirements to files.
- `lib/adapters/` — one file per tool: destinations and rendering. `index.mjs` lists them.
- `lib/plan.mjs` — comparison, conflicts, worktrees, git hook; `lib/transaction.mjs` — writes, backups, restore.
- `lib/registry.mjs`, `lib/blocks.mjs`, `lib/git.mjs`, `lib/util.mjs` — registries, managed blocks, git calls, path and hash helpers.
- `test/*.test.mjs`, with shared fixtures in `test/helpers.mjs`.

## Usage

### Items
- Every item needs a catalog entry: `targets`, then `requires`, `optional`, and `"scope": "global"` where they apply. `instructions` and `template` items must be global. `overrides` (agents only) and the top-level `models` adapt an agent to a tool: see `docs/ai/tool-adapters.md`.
- An agent, skill, rule, or context file that an item cites goes in its `requires`, or in `optional` when the item works without it. `requires` are deployed automatically and transitively; a missing `optional` is only reported.
- Write paths to deployed agents, rules, context, and skills as `{{root}}/...`: rendered as the tool's own folder, for Claude Code `~/.claude` globally and `.claude` in a project. Personal data files keep their fixed path: `~/.claude/user-knowledge.md` and `~/.claude/agent-opt-outs.md`.
- `npm run check` validates the catalog, names, agent and skill `name` and `description` (one line, no backslash), each item against the tools it targets, and the configuration. It does not compare the text of an item with its `requires` and `optional`, nor validate `model`, nor the `tools` of an agent that targets Claude Code only: check those by reading.
- A selected item that does not support one of the target's tools is skipped for that tool when another of them takes it, when it comes from a bundle of which another item supports the tool, or when it comes from the global selection or `everywhere`. An unsupported requirement is always an error.

### Engine
- Run `npm test` after any change to `items/`, `bin/`, `lib/`, or the configuration. It takes about a minute on Windows. It has not been run on Linux yet.
- Tests use throwaway folders and a fake home only. Build new ones on `createSpace` and `createLoadout` in `test/helpers.mjs`; never point a test at the real `~/.claude` or a real project.
- To support a tool, add its adapter to `lib/adapters/index.mjs`; do not branch on the tool elsewhere. Reuse `portableAdapter` in `lib/adapters/common.mjs` when the tool has agents and skills in its own format. An adapter provides:
  - `roots` — its folder, `global` from the home folder and `project` from the project;
  - `owns(rel, scope)` — whether `render` can produce this path. It is the safety check on registries: keep it as narrow as `render`;
  - `problems(item)` — why an item cannot work in this tool, reported by `check`. Refuse what cannot be translated, never drop it silently;
  - `render(item, scope)` — the files to deploy.

## Notes
Invariants to preserve:
- **Plans only read.** `lib/plan.mjs` computes operations and conflicts. A target with a conflict is left untouched, and the others go on.
- **One transaction writes.** `apply` in `lib/transaction.mjs` saves every previous state to `~/.loadout/backups/` before the first write, so `restore` can undo the run. The only other write is `link`, to `loadout.local.json`.
- **Project registries are untrusted.** `.loadout/*.lock.json` comes from the project's repository. Paths no adapter could deploy are refused, and a modified file that only this registry vouches for is never deleted, even with `--force`.
- **Nothing is written outside the target**, links and junctions resolved (`assertInside`).
- **Git runs from a fixed folder**, with the project passed through `-C`: Windows looks for `git.exe` in the working directory first, and a project's own must never run. Call git only through `lib/git.mjs`.
- **Local items are hidden before they are written**, through a managed block in `info/exclude`, and uncovered only after deletion. `restore` runs in reverse order for the same reason.
- **Shared items** deploy only from a commit on the remote main branch, without uncommitted changes in `items/`, `lib/`, `bin/`, or `loadout.config.json`.
- **The git hook text is pinned** by `test/hook.test.mjs`. When `HOOK` changes in `lib/plan.mjs`, add the hash of the old text to `KNOWN_HOOKS`, otherwise hooks already installed are taken for the user's own.

Behavior that surprises:
- A file unknown to the registry is adopted when identical, and is a conflict when different. On the first `sync --global` over a tool folder filled by hand, each differing file is a conflict until `--force`, which keeps a backup.
- New worktrees get the local files through `.worktreeinclude`, which only Claude Code reads, or through the git hook when the project commits its own `.worktreeinclude`. Existing worktrees are refreshed by `sync`.
- A project taken out of the configuration is not cleaned up: run `remove` first, or declare it again.
