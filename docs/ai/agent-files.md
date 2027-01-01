---
description: Use when creating or editing an agent in `ClaudeCode/agents/`, or changing the pipeline rules or `ClaudeCode/context/` files that call agents or skills.
---

# Claude Code agent files

## Current State
`ClaudeCode/agents/` holds fifteen Claude Code subagents, flat, one Markdown file per agent with YAML frontmatter followed by the prompt. The filename has no spaces and matches the kebab-case `name:` field. They are called from the pipeline in `ClaudeCode/rules/` (`planning.md`, `implementation.md`, `quality-agents.md`).

## Relevant Files
- `ClaudeCode/agents/*.md`
- `ClaudeCode/rules/planning.md`, `ClaudeCode/rules/implementation.md`, `ClaudeCode/rules/quality-agents.md` (always loaded)
- `ClaudeCode/context/plan-template.md`, `ClaudeCode/context/pipeline-reports.md`, `ClaudeCode/context/agent-opt-outs.md` (on demand; each file's `description:` says when the rules read it)

## Usage
- Preserve the frontmatter delimiters (`---` at start and end) and keep existing keys unless intentionally changing them.
- **No orphan agents.** Every agent in `ClaudeCode/agents/` must be referenced at least once from `ClaudeCode/rules/`, otherwise it can never be triggered and is dead weight. `Turing` was exactly that under OpenCode: listed in the README, called by nobody. An agent named only in a `ClaudeCode/context/` file is not cited from `rules/` and counts as an orphan.
- Skills have their own no-orphan rule: see `docs/ai/skill-tool-grants.md`.
- Keep the planning/implementation boundary intact when editing either rule: `planning.md` stops at human approval, `implementation.md` executes.
- When changing the implementation pipeline, update together, so they cannot disagree: the Phone-width check (Web UI changes, run by the main session before Wave 1; its screenshots are shown at the Human validation checkpoint), the gate waves (Wave 1 TEST; Wave 2a `hermione` alone; Wave 2b the other read-only audits in parallel; Wave 3 editing agents in sequence; "Wave 2" means 2a and 2b together, which `pr-review` relies on), the Human validation checkpoint between Wave 2a and Wave 2b (that section of `implementation.md` is the single source for its steps; link to it, do not restate them), the contract-and-lots section (contract commit only for worktree lots, lot guard, worktree merge, out-of-list revert), the change classification, the blocking behavior (retests stay within Wave 2a or Wave 2b) and its Legal findings (waiver) paragraph, the loop detection conditions, the documentation ownership (plan-listed AI-context files belong to their lot's owner), the post-agent revalidation, and the behavior rules in `implementation.md`; the routing table and Project opt-outs section in `quality-agents.md`, which defers ordering to those waves; `ClaudeCode/context/agent-opt-outs.md`; the per-agent inputs (including the `general-purpose` lot subagent brief) and the final summary template (including its Work split line and its Human validation row) in `ClaudeCode/context/pipeline-reports.md`; the Work Breakdown section and delegation guide in `ClaudeCode/context/plan-template.md`. The opening sentences of `implementation.md` and `quality-agents.md` reserve the pipeline to the main session; keep them, since subagents load these rules too.
- When changing planning delegation, keep Phase 1b (parallel discovery) in `planning.md` pointing to the Phase 3 table instead of repeating its rows; that table stays the single source for which agent handles what. `Explore` and `general-purpose` are built-in subagent types, not files in `ClaudeCode/agents/`, so the no-orphan rule does not apply to them. When changing the plan critic, keep Plan challenge (Phase 4) in `planning.md`, its `grumpy` row in the Phase 3 table, and the `grumpy` input entry in `ClaudeCode/context/pipeline-reports.md` consistent.
- The plan template's Alternatives Considered section is always present and is where `butt-stallion`'s ideas land; do not add a separate section for them.
- Splitting between `ClaudeCode/rules/` and `ClaudeCode/context/` follows the tier convention in `ClaudeCode/agents/curator.md` (Context tiers).

Verification checks for `ClaudeCode/agents/`: frontmatter parses; `name:` is kebab-case and equals the filename; `model` is one of `sonnet`, `opus`, `haiku`, `fable`, `inherit`; `tools` lists real Claude Code tool names; every referenced agent exists; every agent is cited from `rules/`.

## Notes
- `gatsby`, `timmy`, `otis`, and `turing` intentionally use `model: haiku` to reduce checklist, editorial, and scripted-computation cost (the intent `opencode/big-pickle` served). Do not create fallback duplicate agents; if the cheaper model is inadequate, a human will change it.
- `gatsby` and `timmy` are read-only web auditors with no `Bash`. When they run is set by the web gating in `implementation.md`.
- `phoenix-wright` is a read-only legal / data-protection auditor (`Read`, `Glob`, `Grep`) on `model: inherit`. Only `phoenix-wright`, `timmy`, and `gatsby` can be opted out per project; the mechanism is Project opt-outs in `quality-agents.md`.
- `grumpy` is a read-only adversarial plan critic (`Read`, `Glob`, `Grep`) on `model: inherit`, used only in planning, never as a pipeline gate. Its independence depends on its input, defined in `ClaudeCode/context/pipeline-reports.md`: never pass it the conversation. Its 🔴 is handled by Plan challenge in `planning.md`, not by the implementation blocking behavior.
- Do not grant internet tools casually. `oracle` is the only agent with `WebSearch` and `WebFetch`; why it exists is stated in Phase 3 of `planning.md`.
- `hancock`'s confirmation and reporting contract is in `ClaudeCode/agents/hancock.md`; revalidation after any agent edit is in `implementation.md`.
- `otis`'s Javadoc scope is in `ClaudeCode/agents/otis.md`.
