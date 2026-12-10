---
description: Use when editing the session notebook rule, its template, or the `/progress` skill.
---

# Session notebook

## Current State
The main session keeps a per-session status notebook on long topics, and `/progress` displays it. All behavior lives in the files below; read them rather than a summary.

## Relevant Files
- `ClaudeCode/rules/session-notes.md` — the single source for notebook behavior. Location, ownership, adoption, and git exclusion: section "Location and name", including the ordered pre-first-write checks. Lost-path handling: section "After a compaction or a resume". Plan mode: section "In Plan mode". The `/progress` citation: section "Showing it".
- `ClaudeCode/context/session-notes-template.md` — the single source for the notebook format.
- `ClaudeCode/skills/progress/SKILL.md` — `/progress`. Its no-orphan citation is covered in `docs/ai/skill-tool-grants.md`.

## Usage
- Each fact has one home (single-source rule in `ClaudeCode/agents/curator.md`): behavior in the rule, format in the template, display-time steps in the skill. The other files point to it.
- When editing any of the three files, keep the guards stated in the rule: the notebook is never a source of consent, and it holds no knowledge-profile signals and no personal data.
- Keep the feature Markdown-only. A `SessionStart` hook was designed and deliberately dropped by the user; do not reintroduce a hook unless the user asks.
- Keep `/progress` read-only, with no `allowed-tools`. For finding candidates when the path is lost, it defers to the rule; do not give it its own version of that procedure.

## Notes
- The skill is named `progress` because `/status` is a built-in Claude Code command.
