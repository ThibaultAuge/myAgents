---
description: Use when editing the session notebook rule, its template, or the `/progress` or `/notes` skill.
---

# Session notebook

## Current State
The main session keeps a per-session status notebook on long topics. `/progress` displays it; `/notes` lets the user create it, sync it with the conversation, or record one item. All behavior lives in the files below; read them rather than a summary.

## Relevant Files
- `ClaudeCode/rules/session-notes.md` — the single source for notebook behavior. Location, ownership, adoption, and git exclusion: section "Location and name", including the ordered pre-first-write checks. Lost-path handling: section "After a compaction or a resume". Plan mode: section "In Plan mode". The `/progress` and `/notes` citations: section "Commands".
- `ClaudeCode/context/session-notes-template.md` — the single source for the notebook format.
- `ClaudeCode/skills/progress/SKILL.md` — `/progress`.
- `ClaudeCode/skills/notes/SKILL.md` — `/notes`; the single source for its no-argument and one-item behavior and for which files it may write.
- No-orphan citations of both skills are covered in `docs/ai/skill-tool-grants.md`.

## Usage
- Each fact has one home (single-source rule in `ClaudeCode/agents/curator.md`): behavior in the rule, format in the template, invocation-time steps in each skill. The other files point to it.
- When editing any of these files, keep the guards stated in the rule: the notebook is never a source of consent, and it holds no knowledge-profile signals and no personal data.
- Keep the feature Markdown-only. A `SessionStart` hook was designed and deliberately dropped by the user; do not reintroduce a hook unless the user asks.
- Keep `/progress` read-only, with no `allowed-tools`. `/notes` is the only write command; keep it user-invoked only (`disable-model-invocation: true`) and with no `allowed-tools`, so its writes keep the normal permission prompt. Both skills defer to the rule for finding candidates when the path is lost, the pre-first-write checks, and Plan mode, and to the template for format; do not give either its own version of those procedures.

## Notes
- The skill is named `progress` because `/status` is a built-in Claude Code command.
