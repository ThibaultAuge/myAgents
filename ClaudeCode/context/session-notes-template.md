---
description: Use when creating a session notebook, or the Session notes section of a plan file in Plan mode.
---

# Session notebook template

On-demand companion to `~/.claude/rules/session-notes.md`. The rule decides where the
notebook lives and when it changes; this file holds its format.

Fill it in the conversation's language. Leave a section with "none" rather than removing it.

**Every item starts with a status emoji**, so the state reads at a glance:
✅ done · 🔄 in progress · ⬜ to do · ⛔ blocked (say by what).

**Sections:**
- **Lots** — the planned lots, one line each, with their status.
- **Steps** — the ordered actions that deliver the work beyond the code: the merge order
  when there is more than one pull request, then anything to do after a merge (a setting
  to enable in a console, a migration to run, a flag to switch on, the ticket to update).
  Name each pull request by number once it exists. Keep them in execution order.
- **Open questions** — what still has to be settled: a choice to make, or someone to ask
  (name the team or person). Say who it waits on.
- **Decisions** — what was settled, so an answered question can leave the open list.

Number questions `Q1, Q2…` and decisions `D1, D2…`, and never reuse a number, so later
messages can refer to them. The header's `Next:` line keeps the next free numbers, since
answered questions are dropped; bump it on every new entry. A decision that answers a
question cites it, as in `D2 (Q3)`.

```markdown
# Session notes — [topic]

Plan: [path to the plan file | none] · Notebook: [this file's path] · Updated: [YYYY-MM-DD]
Next: Q[n] · D[n]

## Lots
- ✅ Lot 1 — [short title]
- 🔄 Lot 2 — [short title]
- ⛔ Lot 3 — [short title] (blocked by Q2)

## Steps
- ⬜ Merge PR #123 ([what it carries])
- ⬜ Then merge PR #124
- ⬜ Then enable [setting] in [console]
- ⬜ Update the ticket [KEY]

## Open questions
- ⬜ Q2 — Decide [choice to make] (waiting on [user | Claude])
- ⬜ Q3 — Ask [team or person] about [subject] (waiting on [who asks])

## Decisions
- ✅ D1 — [decision] ([YYYY-MM-DD])
- ✅ D2 (Q1) — [decision that answered Q1] ([YYYY-MM-DD])
```
