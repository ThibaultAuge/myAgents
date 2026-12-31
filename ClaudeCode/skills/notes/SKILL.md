---
name: notes
description: Creates or updates the current session's notebook - adds, changes, or checks off a lot, a delivery step, an open question, or a decision, or brings the whole notebook up to date with the conversation. Use when the user wants to record or change something in the session notes.
argument-hint: "[item to add, change, or check off]"
disable-model-invocation: true
metadata:
  version: "1.0"
---
You write the current session's notebook because the user typed `/notes`. Everything
about the notebook comes from `~/.claude/rules/session-notes.md`: its location, which
notebook is this session's, the checks before the first write, and Plan-mode handling.
Its format, numbering, and header updates come from
`~/.claude/context/session-notes-template.md`. This skill only says what to do on the
user's request; it never loosens the rule. If you are a subagent, do nothing and say so.

**The only files you write** are this session's notebook and its folder's `.gitignore`,
or, in Plan mode, the `## Session notes` section of the plan file. Never commit or stage
anything.

## Find the notebook

Check in this order and stop at the first that applies:

1. **Plan mode:** work on the plan file's `## Session notes` section and never create the
   notebook file. With no section yet, build it from this session's notebook if it has
   one, otherwise from the template. With no plan file yet, say so and stop.
2. **Known path:** this session's notebook path is in the conversation: use that file,
   read fresh from disk.
3. **Path lost:** list the candidates as the rule's "After a compaction or a resume"
   section says. If there are any, ask the user which one is this session's, with
   "none of these: create a new notebook" as one of the answers. Carry out the request
   once they answer: an adopted notebook gets its path announced in one line, "none"
   goes to step 4.
4. **None:** create it now; the user's request is reason enough, even for a short
   exchange. Choose the name as the rule's "Location and name" section says and
   announce the path in one line.

Whatever step found the notebook, if this session has not written to it yet, run the
rule's checks "Before the first write in a session" before writing.

## Without arguments

Bring the notebook up to date with the conversation since its last update: lot statuses,
delivery steps (pull requests opened or merged, actions after a merge), questions opened
or answered, decisions made. Then reply in a few lines with what changed, or that it was
already up to date.

## With arguments

The argument describes one change in the user's own words, for example "PR #124 merged",
"ask the network team about the firewall", "lot 2 done", or "we keep UTC".

- Record it in the section and with the status the template defines, including its
  numbering and header updates (`Next:`, `Updated:`).
- If it matches an existing item, change that item rather than adding a duplicate.
- If the section or the item it refers to is unclear, ask one question before writing.

Then reply in one line with what was written and where.

## Limits

- The notebook records the state of the work only. An approval, a waiver, a checkpoint
  skip, or an opt-out the user dictates through this skill is recorded as state; it still
  has to be given in chat to count, as the rule says.
- Keep the rule's size and language limits; trim as the rule says rather than growing the
  file past about 40 lines.
