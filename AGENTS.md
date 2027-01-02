# Repository Instructions

## Scope
- Reusable agents, rules, and skills (the "items"), written for Claude Code, plus `loadout`, the Node command that deploys them globally and to projects, for Claude Code, OpenCode, and Vibe. Items are Markdown; agents and skills have YAML frontmatter.

## Layout
- `items/agents/` — subagents (`docs/ai/agent-files.md`).
- `items/rules/` — always-loaded rules: the pipeline (`docs/ai/agent-files.md`), the user knowledge profile (`docs/ai/user-knowledge-profile.md`), and the session notebook (`docs/ai/session-notes.md`).
- `items/context/` — on-demand companions to the rules; tiering per `items/agents/curator.md` (Context tiers).
- `items/skills/` — skills (`docs/ai/skill-tool-grants.md`).
- `items/templates/` — files created once in `~/.claude/`, never overwritten.
- `items/instructions/global.md` — source of `~/.claude/CLAUDE.md`. Not a repo-local readme.
- `items/catalog.json`, `loadout.config.json`, `bin/`, `lib/`, `test/` — catalog, configuration, and engine (`docs/ai/loadout-engine.md`).
- `docs/ai/` — on-demand AI context (index below). `docs/` otherwise holds repository imagery, including `overview.png` linked from `README.md`.
- `plans/` — git-ignored: plans written per `items/rules/planning.md`, and `plans/session-notes/` per `docs/ai/session-notes.md`.

## Invariants
- Every committed artifact is written in English.
- `curator` is the only agent that updates AI-facing current-state docs: the AI context paths in the change classification of `items/rules/implementation.md`, and their sources in `items/`. `otis` writes human-facing docs only.
- Each fact is documented in one place; other docs link to it (single-source rule in `items/agents/curator.md`).
- `~/.claude/user-knowledge.md`, `~/.claude/agent-opt-outs.md`, and `loadout.local.json` are personal: never commit them.
- Edit items here, never their deployed copies. An edit has no effect until `loadout sync`; after a frontmatter change, also restart the tool.
- After changing items, configuration, or the engine, run `npm run check` and `npm test`. They do not judge prompts: also read the changed Markdown for broken references and contradictions with related items.

## AI context index
- `docs/ai/loadout-engine.md` — Use when adding, renaming, or removing an item or its `items/catalog.json` entry, changing the loadout configuration, or editing the engine in `bin/`, `lib/`, or `test/`.
- `docs/ai/agent-files.md` — Use when creating or editing an agent in `items/agents/`, or changing the pipeline rules or `items/context/` files that call agents or skills.
- `docs/ai/skill-tool-grants.md` — Use when creating or editing a skill in `items/skills/`, especially its `allowed-tools` frontmatter.
- `docs/ai/user-knowledge-profile.md` — Use when editing the user knowledge rule, its profile template, or the `/knowledge` skill.
- `docs/ai/session-notes.md` — Use when editing the session notebook rule, its template, or the `/progress` or `/notes` skill.
- `docs/ai/tool-adapters.md` — Use when adding or editing an agent or a skill that targets OpenCode or Vibe, changing `overrides` or `models` in `items/catalog.json`, or editing an adapter in `lib/adapters/`.

Human documentation: `README.md` and `docs/`.
