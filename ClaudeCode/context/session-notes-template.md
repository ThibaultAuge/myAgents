---
description: Use when creating a session notebook, or the Session notes section of a plan file in Plan mode.
---

# Session notebook template

On-demand companion to `~/.claude/rules/session-notes.md`. The rule decides where the
notebook lives and when it changes; this file holds its format.

Fill it in the conversation's language. Leave a section with "none" rather than removing it.
Number questions `Q1, Q2…` and decisions `D1, D2…`, and never reuse a number, so later
messages can refer to them. The header's `Next:` line keeps the next free numbers, since
answered questions are dropped; bump it on every new entry. A decision that answers a
question cites it, as in `D2 (Q3)`.

```markdown
# Session notes — [topic]

Plan: [path to the plan file | none] · Notebook: [this file's path] · Updated: [YYYY-MM-DD]
Next: Q[n] · D[n]

## Lots
- [x] Lot 1 — [short title]
- [ ] Lot 2 — [short title] (in progress)
- [ ] Lot 3 — [short title] (blocked by Q2)

## Open questions
- Q2 — [question] (asked [YYYY-MM-DD], waiting on [user | Claude | someone named])

## Decisions
- D1 — [decision] ([YYYY-MM-DD])
- D2 (Q1) — [decision that answered Q1] ([YYYY-MM-DD])

## Next step
[One or two lines.]
```
