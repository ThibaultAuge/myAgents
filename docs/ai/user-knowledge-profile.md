---
description: Use when editing the user knowledge rule, its profile template, or the `/knowledge` skill.
---

# User knowledge profile

## Current State
A global per-user profile records how well the user knows each technical domain. Its behavior is defined in the files below; read them rather than a summary.

## Relevant Files
- `items/rules/user-knowledge.md` — always loaded: scale, per-question loop, probe conditions, update bounds, write timing, reporting format, and how a `/knowledge` set or forget interacts with pending signals, Plan mode, and a denied write.
- `items/context/user-knowledge-details.md` — on demand: probe form and answer scoring, and the profile template with its sync requirement against `items/templates/user-knowledge.md`.
- `items/templates/user-knowledge.md` — the empty profile template. A global sync creates `~/.claude/user-knowledge.md` from it if missing, and never updates or removes it.
- `items/skills/knowledge/SKILL.md` — `/knowledge` commands and what the skill does while it runs. Its no-orphan citation is covered in `docs/ai/skill-tool-grants.md`.
- `items/instructions/global.md` — holds the `@~/.claude/user-knowledge.md` import.

## Usage
- Each fact has one home among these files (single-source rule in `items/agents/curator.md`). Behavior the main session applies on every message goes in the rule; detail needed only when probing or creating the file goes in the context file; behavior needed only while `/knowledge` runs goes in the skill. The other files point to it.

## Notes
- The rule forbids keeping the profile under `~/.claude/rules/`. The repo-side reason: loadout deploys the rule itself to `~/.claude/rules/user-knowledge.md`, the same filename.
- The rule, its context file, the template, and the skill are `"scope": "global"` in `items/catalog.json`: a project folder must never supply the personal profile's template. The pipeline rules list the rule as `optional`, so they must keep working without a profile.
- `items/templates/user-knowledge.md` must stay free of personal data.
