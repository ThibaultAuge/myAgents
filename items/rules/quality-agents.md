# Quality agent routing

This routing is applied only by the main session. A subagent does only the task in its
brief.

After implementation, inspect the actual changes and route them to the agents whose
expertise is genuinely relevant. Do not invoke agents mechanically when they add no
value. The waves in `implementation.md` are the single source for when and in what
order these gates run, and which run in parallel.

## Signal to agent

| Signal in the diff | Agent | Role |
|---|---|---|
| Code, tests, APIs, or build scripts changed | `dexter` | Writes unit, integration, and API contract tests |
| Code or a non-trivial prompt/workflow changed | `hermione` | Reviews for bugs, performance, maintainability |
| Files that generate HTML | `gatsby` | SEO audit — meta tags, semantic structure, performance signals |
| Files that generate HTML or UI behavior | `timmy` | Accessibility audit against WCAG 2.1 AA |
| Auth, secrets, permissions, external calls, user input, config, dependencies, env vars | `neo` | Security audit |
| Personal data / legal change, as classified in `implementation.md` | `phoenix-wright` | Legal and data-protection audit, and legal documents kept current |
| Refactor, removal, rename, replaced component | `hancock` | Dead code detection and removal |
| `AGENTS.md`, `CLAUDE.md`, `docs/ai/**/*.md`, `.claude/rules/**`, `.claude/context/**`, `.claude/agents/**`, `.claude/skills/**` | `curator` | AI-facing context documentation |
| README, API reference, user guide, changelog, Javadoc | `otis` | Human-facing documentation |
| Any numeric result, statistic, or unit conversion, at any point | `turing` | Executes Python so the figure is computed, never inferred |

`dexter` writes tests; `hermione` reviews code. They are not interchangeable.

Call `gatsby` and `timmy` only when rendered content actually changed — a backend-only
diff triggers neither.

## Project opt-outs

The user can opt a project out of `phoenix-wright`, `timmy`, and `gatsby`, and only
those, in their personal file `~/.claude/agent-opt-outs.md`, never in a project file. An
opted-out agent is called neither in planning nor in implementation. Before Phase 3 of
planning, before naming the remaining gates at the human validation checkpoint, and again
before Wave 2b, and whenever the user asks in their own chat words to opt a
project out or back in, read `{{root}}/context/agent-opt-outs.md` and follow it. Only
the main session reads or writes the opt-out file; subagents never touch it.

A project may also be set up without one of these three agents. When the one a step calls for
is not among the available agents, skip that step and report it as `⏭ agent not installed`.
Any other missing agent is a broken installation: stop and tell the user.

## Parallel sessions

When the user wants a separate topic handled in its own session and worktree, point them to
`/parallel <topic>`. Only the user starts it.

## Reviewing a pull request

To review someone else's pull request, the user runs the `pr-review` skill:
`/pr-review <PR URL | number> [@org/team] [--tests]`. It reuses this routing read-only: the
PR's GitHub checks stand for the tests, a local install, test, and typecheck run only with
`--tests` (it executes the PR's code), then the Wave 2 audits, never a Wave 3 editing agent nor
`dexter`. It writes nothing to GitHub and stops on
none of its findings: it regrades them on its own Critical / Major / Minor scale, defined in
the skill, and prints a report with a merge verdict. That scale is separate from the shared
vocabulary below: its 🟠 means Major, not `neo` HIGH.

## Shared reporting vocabulary

The audit agents share a vocabulary so their reports stay comparable:

- **Severity** — 🔴 BLOCKING or CRITICAL, 🟠 HIGH (`neo` only), 🟡 WARNING or
  NON-BLOCKING, 🔵 SUGGESTION or INFORMATIONAL
- **Verdict** — `APPROVE`, `APPROVE WITH SUGGESTIONS`, `APPROVE WITH WARNINGS`,
  `REQUEST CHANGES`
- **Skip marker** — ⏭ followed by the reason a gate did not run

`hancock` is the exception: it reuses 🔴/🟡/🔵 for **removal confidence**, not severity.
Its 🔴 means "safe to delete", not "stop". Only `hermione`, `gatsby`, `timmy`, `neo`, and
`phoenix-wright` emit pipeline-stopping findings.

`grumpy` (planning only) uses the verdicts `SOUND`, `SOUND WITH RESERVATIONS`, and
`RETHINK`. Its 🔴 is handled by Plan challenge in `planning.md`, not by the blocking
behavior of `implementation.md`; it is not a pipeline-stopping agent.

Address relevant findings before considering the task complete. A 🔴 severity finding stops
the pipeline; see the blocking behavior section of `implementation.md`.
