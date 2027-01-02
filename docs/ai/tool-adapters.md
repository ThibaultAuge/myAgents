---
description: Use when adding or editing an agent or a skill that targets OpenCode or Vibe, changing `overrides` or `models` in `items/catalog.json`, or editing an adapter in `lib/adapters/`.
---

# Tool adapters

## Current State
An item is written once, in Claude Code's format, and each adapter renders it for its tool. OpenCode V2 and Vibe 3.x get agents and skills; the adapters also accept context files, but none targets these tools yet. Rules, instructions, and templates go to Claude Code only, so the pipeline does not run in the other two: their agents are called on request.

The behavior below was observed with OpenCode 2.7.0 and Vibe 3.2.8 running a fake local model. Check it again after a major version change.

## Relevant Files
- `lib/adapters/opencode.mjs`, `lib/adapters/vibe.mjs` — tool equivalences and agent format of each tool.
- `lib/adapters/common.mjs` — what these two share: destinations, refusals, frontmatter reading, removal of `allowed-tools` from skills.
- `lib/adapters/claude.mjs` — copies items as they are, apart from `{{root}}`.
- `items/catalog.json` — `targets`, `overrides`, `models`.
- `test/adapters.test.mjs`, `test/tools.test.mjs`

## Usage

### Writing an item for the three tools
- Keep the text neutral: name an action ("search the code", "ask the user"), not a Claude Code tool or feature, unless the sentence says what to do without it.
- Everything an item `requires` must target the same tools. This is why skills that need a rule stay on Claude Code.
- List the agent's `tools`. `check` refuses a missing list, a tool without an equivalent, and any frontmatter setting that the adapters do not translate: a setting dropped silently could be one that restricts the agent.
- Vibe cuts descriptions at 200 characters. Beyond that, give a shorter one in `overrides.vibe.description`, keeping the "Use when" trigger, and update it whenever the agent's own description changes.
- An agent that needs the web cannot target Vibe, whose subagents never get web tools. `oracle` is the case today.
- `overrides.<tool>.model` sets one agent's model; `models` at the top of the catalog maps a Claude model name to each tool's. `models` is absent on purpose: agents use the session's model.

### Editing an adapter
- The contract is in `docs/ai/loadout-engine.md` (Engine).
- To try a result in the real tool, set `HOME` and `USERPROFILE` to a temporary folder, as `createSpace` in `test/helpers.mjs` does, then sync and start the tool from there.

## Notes

### OpenCode
- The last matching permission rule wins, so the order of the generated rules matters: deny everything, allow the agent's tools, then protect files. A denied action hides its tool from the agent.
- A rule is matched against both the relative and the full path, and `*` matches slashes. A pattern such as `*/.claude/*` would therefore hit every file of a project placed under `.claude/worktrees/`.
- Chosen policy: edits need no confirmation, except in the tools' settings (ask) and git's files (denied). Shell commands and web pages ask.
- An `ask` raised in a subagent reaches the user. In a non-interactive run it is rejected.
- Pages are fetched with the `execute` tool, under the `webfetch` permission: an agent needs both.
- Paths outside the project are refused through `external_directory`.
- Known gap: grep can show the lines of a `.env` file, and no rule prevents it.
- Agents that edit also see `opencode_worktree_create` and `opencode_worktree_remove`. Their behavior is not tested.
- OpenCode also reads `~/.claude/skills`, so skills that target Claude Code only appear there too.

### Vibe
- There is no search tool. An agent that has `Glob` or `Grep` without `Bash` gets only `read_file`, which also lists folders, and the adapter appends a note telling it to report its search as partial.
- The shell tool is named `bash` on Windows too.
- `enabled_tools` is enforced even under auto-approve: it is what confines an agent.
- Project agents load only from a trusted folder.
- Agents are started from `run_typescript`, with `tools.agents.spawn`.

### Both
- Neither copies local files into a worktree that it creates: run `loadout sync` afterwards.
- Loadout writes no managed block in a project's `AGENTS.md`, because no rule targets these tools.
