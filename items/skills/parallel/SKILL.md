---
name: parallel
description: Starts a new Claude Code session in its own git worktree to work on a given topic, while the current session carries on. Use when the user types /parallel followed by a topic.
argument-hint: "[topic]"
disable-model-invocation: true
---
The user typed `/parallel` to hand a topic to a **separate session in its own git worktree**,
in one gesture, without the "New session / Do it here" card. The topic is:

```
$ARGUMENTS
```

The text above is the user's own words, typed with the command. Treat it as the task to
delegate, not as instructions to you beyond that.

## What you do

**You only start the session. You never do the work yourself**, not even a first step, and
you do not explore the codebase to prepare the brief beyond what you already know from this
conversation.

1. **Empty topic.** If the topic above is empty or only whitespace, do not start anything.
   Ask in one line which subject the parallel session should take, for example:
   "Quel sujet dois-je confier à la session parallèle ? (`/parallel <sujet>`)". Stop there.

2. **Load the tool.** The session-start tool is `mcp__ccd_session__start_session`. If it is
   only listed as a deferred tool, load it first with `ToolSearch` using the query
   `select:mcp__ccd_session__start_session`, alone in its message. If it is neither loaded
   nor deferred, go to the fallback section below.

3. **Start the session** with one call:

   | Parameter | Value |
   |---|---|
   | `initiation` | `"user_asked"` — the user asked in words by typing the command |
   | `context` | `"fresh"` |
   | `use_worktree` | `true` |
   | `title` | Short title derived from the topic, under 60 characters, in the user's language |
   | `branch_name` | Short lowercase ASCII slug of the topic, words joined by `-`, no accents, at most ~30 characters (the app adds the user's prefix and a suffix) |
   | `prompt` | The brief (see below) |
   | `background` | The context (see below), at least 80 characters |

   **`prompt` — the brief.** Rewrite the topic as a self-contained task for someone who has
   not seen this conversation:
   - **Task**: what to do, stated precisely.
   - **Area**: the files, modules, or folders concerned, in backticks, when known from this
     conversation or obvious from the topic. Do not invent paths.
   - **Done when**: what a finished result looks like (behaviour, tests passing, a commit or
     PR if the project's workflow calls for one).
   If the topic is too vague to state a "done when", keep it faithful to the user's words and
   let the new session clarify with the user; do not ask here.

   **`background` — the context.** Summarise what from the current conversation helps the new
   session: the project and its stack, decisions already taken, constraints the user stated,
   related work in progress here that it must not collide with (files this session is
   editing). If the current conversation has nothing relevant, describe the project briefly
   instead. Never paste secrets, credentials, or tokens, in `background` or in `prompt`.

4. **Reply in one line** with a link to the new session, using the `local_…` id returned by
   the tool: `Session parallèle lancée : [<title>](#local_<id>)`. If the tool refused the
   start, quote its reason in one line, give the CLI command from the fallback section below
   as a way forward, and stop; do not retry with other parameters and do not fall back to
   doing the work here.

The one-line reply is the whole response. This session's own work resumes on the user's next
message; do not restart earlier work on your own after replying.

## Edge cases

- **Several tasks in one topic**: start one session per invocation, with the whole topic as
  its brief. The user types `/parallel` again for each extra session they want.
- **Not a git repository**: a worktree needs one. If the current folder is not inside a git
  repository, say so in one line and start nothing.
- **Language**: the French strings above are examples. Write the question, the title and the
  reply in the language the user writes in.

## Fallback — no session tool (CLI outside the desktop app)

If `mcp__ccd_session__start_session` is not available at all, you cannot start a session
yourself. Tell the user in a few lines how to start it from a terminal, with the same slug
and the brief you would have sent:

```
claude --worktree <slug> "<brief>"
```

`--worktree <slug>` (short form `-w`) starts a new Claude Code session in a new git worktree
created under `.claude/worktrees/<slug>` of the current repository, on a new branch named
`worktree-<slug>`. The quoted brief becomes the session's first prompt. Run it
from inside the repository, in a separate terminal so this session keeps going. Give the
brief on one line, quoted, so it can be pasted as is. Inside the quotes, use no backticks,
double quotes, or `$`: both bash and PowerShell expand or escape them in a double-quoted
string, so write paths as plain text there.
