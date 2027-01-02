---
description: Use when creating or editing an agent in `items/agents/`, or changing the pipeline rules or `items/context/` files that call agents or skills.
---

# Agent files

## Current State
`items/agents/` holds fifteen subagents in Claude Code's format, flat, one Markdown file per agent with YAML frontmatter followed by the prompt. The filename has no spaces and matches the kebab-case `name:` field. They are called from the pipeline in `items/rules/` (`planning.md`, `implementation.md`, `quality-agents.md`).

## Relevant Files
- `items/agents/*.md`
- `items/rules/planning.md`, `items/rules/implementation.md`, `items/rules/quality-agents.md` (always loaded)
- `items/context/plan-template.md`, `items/context/pipeline-reports.md`, `items/context/agent-opt-outs.md` (on demand; each file's `description:` says when the rules read it)
- `items/catalog.json` — declares which items each one needs; see `docs/ai/loadout-engine.md` (Items), also for the `{{root}}` path convention.

## Usage
- Preserve the frontmatter delimiters (`---` at start and end) and keep existing keys unless intentionally changing them.
- Agents are also deployed to OpenCode and Vibe. Before changing an agent's description, `tools`, or frontmatter keys, or naming a tool in its prompt, read `docs/ai/tool-adapters.md` (Writing an item for the three tools).
- **No orphan agents.** Every agent in `items/agents/` must be referenced at least once from `items/rules/`, otherwise it can never be triggered and is dead weight. An agent named only in an `items/context/` file is not cited from `rules/` and counts as an orphan.
- Skills have their own no-orphan rule: see `docs/ai/skill-tool-grants.md`.
- Keep the planning/implementation boundary intact when editing either rule: `planning.md` stops at human approval, `implementation.md` executes.
- When changing the implementation pipeline, update together, so they cannot disagree:
  - In `implementation.md`:
    - the Phone-width check, run by the main session before Wave 1 and repeated on every later Web UI delta; its screenshots are shown at the Human validation checkpoint;
    - the gate waves. "Wave 2" means 2a and 2b together, which `pr-review` relies on;
    - the Human validation checkpoint, the single source for its steps and for what counts as the user's word (approval, skip, waiver, opt-out, deletion confirmation). Link to it, do not restate it;
    - the contract-and-lots section, the change classification, the loop detection conditions, the post-agent revalidation, and the behavior rules;
    - the blocking behavior, whose retest path differs before and after the checkpoint, and its Legal findings (waiver) paragraph;
    - the documentation ownership, including Files deployed by loadout (generated copies), which `items/agents/curator.md` mirrors for its own edits.
  - In `quality-agents.md`: the routing table, which defers ordering to those waves, and Project opt-outs.
  - `items/context/agent-opt-outs.md`.
  - In `items/context/pipeline-reports.md`: the per-agent inputs (including the `general-purpose` lot subagent brief) and the final summary template (including its Work split line and its Human validation row).
  - In `items/context/plan-template.md`: the Work Breakdown section and delegation guide.
- The opening sentences of `implementation.md` and `quality-agents.md` reserve the pipeline to the main session; keep them, since subagents load these rules too.
- When changing planning delegation, keep Phase 1b (parallel discovery) in `planning.md` pointing to the Phase 3 table instead of repeating its rows; that table stays the single source for which agent handles what. `Explore` and `general-purpose` are built-in subagent types, not files in `items/agents/`, so the no-orphan rule does not apply to them. When changing the plan critic, keep Plan challenge (Phase 4) in `planning.md`, its `grumpy` row in the Phase 3 table, and the `grumpy` input entry in `items/context/pipeline-reports.md` consistent.
- The plan template's Alternatives Considered section is always present and is where `butt-stallion`'s ideas land; do not add a separate section for them.
- Splitting between `items/rules/` and `items/context/` follows the tier convention in `items/agents/curator.md` (Context tiers).

Verification by reading, for what `npm run check` does not cover: `model` is one of `sonnet`, `opus`, `haiku`, `fable`, `inherit`; `tools` lists real Claude Code tool names; every referenced agent exists; every agent is cited from `rules/`.

## Notes
- `gatsby`, `timmy`, `otis`, and `turing` intentionally use `model: haiku` to reduce checklist, editorial, and scripted-computation cost. Do not create fallback duplicate agents; if the cheaper model is inadequate, a human will change it.
- `gatsby` and `timmy` are read-only web auditors with no `Bash`. When they run is set by the web gating in `implementation.md`.
- `phoenix-wright` is a read-only legal / data-protection auditor (`Read`, `Glob`, `Grep`) on `model: inherit`.
- Only `phoenix-wright`, `timmy`, and `gatsby` can be opted out of, or not installed in, a project; both cases are defined in Project opt-outs in `quality-agents.md`. In `items/catalog.json` they stay `optional` for the items that call them; every other agent the pipeline calls is required.
- `grumpy` is a read-only adversarial plan critic (`Read`, `Glob`, `Grep`) on `model: inherit`, used only in planning, never as a pipeline gate. Its independence depends on its input, defined in `items/context/pipeline-reports.md`: never pass it the conversation. Its 🔴 is handled by Plan challenge in `planning.md`, not by the implementation blocking behavior.
- Do not grant internet tools casually. `oracle` is the only agent with `WebSearch` and `WebFetch`; why it exists is stated in Phase 3 of `planning.md`.
- No agent sets a temperature: only the prose of `butt-stallion` (creative register) and `turing` (computed, never inferred) holds that behavior. Keep it when editing them.
- `hancock`'s confirmation and reporting contract is in `items/agents/hancock.md`; revalidation after any agent edit is in `implementation.md`.
- `otis`'s Javadoc scope is in `items/agents/otis.md`.
