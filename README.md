# My Agents

This repository holds reusable **agents, rules, skills, and templates** for AI coding tools that plan, implement, and check work. Every item lives under `items/`. A small Node command, `loadout`, copies the items into the home folder of each tool and into the tool folders of the projects you declare. Claude Code loads them at startup.

Claude Code receives the full configuration. OpenCode V2 and Vibe 3.x receive the agents and the `jira-comment` skill. See [OpenCode and Vibe](#opencode-and-vibe).

In Claude Code, the workflow is cost-aware. Each change runs only the validation gates that fit the files it touched, and the read-only audits run in parallel. The checklist-style audit agents and the documentation and computation agents use the `haiku` model.

![Overview](docs/overview.png)

## Installation

### Requirements

- **Node.js 22 or later.** Check with `node --version`. The command has no other dependencies.
- **git.** Check with `git --version`.
- **Platform.** The command is tested on Windows. It has not been tested on Linux yet.

### First run

Run every command from the root of this repository.

1. Create your personal configuration from the example.

   ```powershell
   Copy-Item loadout.local.example.json loadout.local.json
   ```

   On macOS or Linux, use `cp loadout.local.example.json loadout.local.json`.

2. Open `loadout.local.json` and adapt it. Keep the `global` section to choose what goes into the home folder of each tool in `global.tools`. In `projects`, delete the `example` entry, or change its `path` and `repo` to a project on this machine. This file is git-ignored and personal. Never commit it.

3. Check the items and the configuration.

   ```bash
   node bin/loadout.mjs check
   ```

4. Preview the global deployment. Nothing is written.

   ```bash
   node bin/loadout.mjs sync --global --dry-run
   ```

5. Deploy to `~/.claude/`.

   ```bash
   node bin/loadout.mjs sync --global
   ```

6. Restart Claude Code. It loads agents and rules at startup. Files in `context/` are read on demand.

`node bin/loadout.mjs` with no arguments prints the commands and options. Command messages shorten the command name to `loadout`, for example `loadout restore <backup>`. Run it as `node bin/loadout.mjs restore <backup>`.

### Conflicts and backups

`sync` creates missing files, updates the files that loadout deployed earlier, and adopts files that are already identical to the item. A file is a **conflict** when you changed it after loadout deployed it, or when loadout did not create it and it differs from the item. The command leaves that target untouched, deploys the others, and exits with code 1.

The global instructions item `items/instructions/global.md` becomes `~/.claude/CLAUDE.md`. If you already have that file, it is a conflict. Merge your own instructions into `items/instructions/global.md` before you use `--force`.

To overwrite the conflicting files, review the dry run, then run:

```bash
node bin/loadout.mjs sync --global --force
```

`--force` overwrites modified or unknown files. It keeps a backup of every previous state in `~/.loadout/backups/` first.

To undo a run:

```bash
node bin/loadout.mjs restore              # list the backups
node bin/loadout.mjs restore <backup>     # undo that run
```

Add `--dry-run` to preview a restore. A restore stops on files that changed since that run. Undo the later runs first, or add `--force`.

### Commands

| Command | Purpose |
|---|---|
| `check` | Validate the items and the configuration. |
| `list` | Show every item and the targets where it is used. |
| `link <project> <path>` | Record where a project lives on this machine. |
| `status [project...] [--global]` | Compare what is deployed with the items. |
| `sync [project...] [--global]` | Deploy. With no name, deploy everything. |
| `remove <project...> \| --global [--tool <tool>]` | Remove what was deployed. |
| `restore [backup]` | Undo a run, or list the backups. |

The options are `--dry-run` (for `sync`, `remove`, and `restore`) and `--force` (for `sync`, `remove`, and `restore`). `--tool <tool>` limits `remove --global` to the files of one tool.

Loadout never commits or pushes.

### Adding a project

Choose the place for a project by who needs it.

| Who needs it | Where to declare it | Committed? |
|---|---|---|
| Only me | `projects` in `loadout.local.json`, with `path` | No |
| My team | `projects` in `loadout.config.json`, with `repo` | Yes, in this repository |
| Everyone on the project | `shared` in `loadout.config.json` | Yes, in the project repository |

A personal project needs a `path`, at least one tool, and the items to deploy. Add it to `loadout.local.json`:

```json
{
  "projects": {
    "scratch": {
      "path": "C:/work/scratch",
      "tools": ["claude"],
      "local": ["bundle:pipeline"]
    }
  }
}
```

A team project needs a `repo`. Declare it in `loadout.config.json`, then record its path on your machine:

```json
{
  "projects": {
    "my-app": {
      "repo": "github.com/owner/my-app",
      "tools": ["claude"],
      "local": ["bundle:pipeline"]
    }
  }
}
```

```bash
node bin/loadout.mjs link my-app C:/work/my-app
node bin/loadout.mjs sync my-app --dry-run
node bin/loadout.mjs sync my-app
```

`link` writes the path to `loadout.local.json`. `sync` never commits. After a sync, review the files in the project and commit them yourself.

Before you take a project out of the configuration, run `remove` for it. A project that is no longer declared is not cleaned up. To clean it up, declare it again, run `remove <project>`, and then remove its entry.

```bash
node bin/loadout.mjs remove my-app --dry-run
node bin/loadout.mjs remove my-app
```

### Shared items and worktrees

- **Shared items deploy only from a commit.** A `shared` item is deployed only from a commit on the remote `main` branch of this repository. The deploy also refuses uncommitted changes in `items/`, `lib/`, `bin/`, or `loadout.config.json`.
- **Optional agents.** `gatsby`, `timmy`, and `phoenix-wright` are optional for each project. A project without them skips their gates, and the final summary gives the reason.
- **New worktrees.** For Claude Code, a new git worktree of a declared project receives its local files automatically. The automatic delivery does not apply when the project sets a custom `core.hooksPath`, or when it has an existing post-checkout hook and commits its own `.worktreeinclude`.
## Permission rule

The main session updates the user knowledge profile silently. Without a permission rule, Claude Code asks you to approve each write. To allow those writes, add the rule to the `allow` list in `~/.claude/settings.json`. The first entry covers the profile. The last two entries are optional and cover the session notebook, described below. If the file already has a `permissions` block, merge the entries into it:

```json
{
  "permissions": {
    "allow": [
      "Edit(~/.claude/user-knowledge.md)",
      "Edit(**/plans/session-notes/*.md)",
      "Edit(**/plans/session-notes/.gitignore)"
    ]
  }
}
```

The rule in `items/rules/user-knowledge.md` points to this section for the same setting.

The session notebook is a status file for long topics. It is described in `items/rules/session-notes.md`. Without the two optional entries, each notebook update asks for approval. Before you add them, note these points:

- **Start Claude Code at the project root.** The patterns are relative to the directory where Claude Code starts. They match only when it starts at the project root. Otherwise each notebook write prompts you.
- **The rules apply to every project on the machine.** That includes clones you did not write. The rule itself refuses to write when `plans/` or `plans/session-notes/` is a symlink or a junction, so a cloned repository cannot redirect the notebook elsewhere.
- **`Edit` rules also cover the `Write` tool.** The notebook is created with `Write`, so the same rule allows it.

## Claude Code configuration

Only Claude Code receives this configuration. The rules, the global instructions, the templates, and every skill except `jira-comment` stay with it.

The configuration has five parts. `items/instructions/global.md` becomes `~/.claude/CLAUDE.md`, which sets the top-level workflow and imports the user knowledge profile. The rules in `rules/` hold the planning and implementation logic. The subagents in `agents/` do specialized work when the main session calls them. The skills in `skills/` are commands you type in a session. The reference files in `context/` hold templates and report formats that the rules read on demand. The `templates/` folder holds files that loadout creates once and never overwrites.

`items/catalog.json` lists every item, the tool it targets, and the items it requires or optionally uses. The loadout engine in `bin/`, `lib/`, and `test/` reads it.

```mermaid
flowchart TD
    Session[Main session]
    Planning[rules/planning.md]
    Implementation[rules/implementation.md]
    Quality[rules/quality-agents.md]

    Butt[butt-stallion]
    Samuel[samuel-morse]
    Oracle[oracle]
    Barbapapa[barbapapa]
    Explore[Explore]
    Grumpy[grumpy]
    Lots[general-purpose lots]
    Neo[neo]
    Phoenix[phoenix-wright]
    Dexter[dexter]
    Hermione[hermione]
    Gatsby[gatsby]
    Timmy[timmy]
    Hancock[hancock]
    Curator[curator]
    Otis[otis]
    Turing[turing]

    Session --> Planning
    Session --> Implementation
    Implementation --> Quality
    Implementation --> Lots

    Planning --> Butt
    Planning --> Samuel
    Planning --> Neo
    Planning --> Phoenix
    Planning --> Oracle
    Planning --> Barbapapa
    Planning --> Explore
    Planning --> Grumpy

    Quality --> Dexter
    Quality --> Hermione
    Quality --> Gatsby
    Quality --> Timmy
    Quality --> Neo
    Quality --> Phoenix
    Quality --> Hancock
    Quality --> Curator
    Quality --> Otis

    Implementation --> Turing
    Session -. external research on request .-> Oracle
```
*Figure: the main session reads the rule files, which route work to the subagents relevant to the phase and to the files that actually changed.*

### Rules

Rules are Markdown files that the main session follows. They do not run as separate processes.

| File | Role |
|---|---|
| `items/instructions/global.md` | Top-level workflow, deployed as `~/.claude/CLAUDE.md`. Imports `~/.claude/user-knowledge.md`. |
| `items/rules/planning.md` | Plan mode. Clarifies requirements, runs independent discovery in parallel with the questions, consults specialists, writes the plan to `plans/` with a Work Breakdown, has `grumpy` challenge the plan before approval, and stops at human approval. |
| `items/rules/implementation.md` | Executes an approved plan. Delegates the lots the plan marks delegable, classifies changes, runs the review, then stops at a human validation checkpoint before the finishing quality gates. It writes the final summary. |
| `items/rules/quality-agents.md` | Routes changed files to subagents and defines the shared severity vocabulary. |
| `items/rules/user-knowledge.md` | Rules for the user knowledge profile. |
| `items/rules/session-notes.md` | Session notebook. On long topics, keeps a short status file per session in `plans/session-notes/`: lots, delivery steps (pull request merge order, actions after a merge), open questions, and decisions, each item marked ✅ done, 🔄 in progress, ⬜ to do, or ⛔ blocked. The folder ignores itself, so the file is never committed. Claude re-reads it after a compaction or a resume. |

Detailed templates and report formats live in `items/context/`. Each rule names the file to read at the step that needs it.

The legacy OpenCode orchestrators map to these rules and to built-in features:

- `Bob the Builder` → `items/rules/implementation.md`
- `Dora the Explorer` → `items/rules/planning.md`
- `Argus` → the `pr-review` skill (see Skills). The built-in `/code-review` and `/security-review` skills remain available for a local branch.

### Documentation tiers

Every project that uses this configuration splits its documentation into three tiers.

- **Root `AGENTS.md` or `CLAUDE.md`** loads on every request. It stays a minimal index that points to the topic files.
- **`docs/ai/`** holds AI notes, one topic per file. Each file starts with a `description: Use when …` line, is listed in the root index, and is read on demand. The `curator` agent maintains it.
- **`README.md` and `docs/`** hold human docs. The `otis` agent maintains them.

### Agents

Subagents run in their own context and return a report to the main session. A subagent cannot call another subagent. Only the main session starts agents.

| Agent | Model | File | Purpose |
|---|---|---|---|
| `barbapapa` | inherit | `items/agents/barbapapa.md` | Reads UI images or existing HTML/CSS, then generates a reusable `style.css` plus a fixed `demo.html` validation page. |
| `butt-stallion` | inherit | `items/agents/butt-stallion.md` | Generates unconventional ideas during planning. |
| `curator` | inherit | `items/agents/curator.md` | Maintains AI-facing current-state documentation and agent context files. |
| `dexter` | inherit | `items/agents/dexter.md` | Writes unit, integration, and API contract tests for modified code. It cannot run them; the main session runs the suite. |
| `grumpy` | inherit | `items/agents/grumpy.md` | Adversarial plan critic, used only during planning. Runs after the plan file is written and before approval. It gives a pre-mortem, checks the plan's assumptions against the code, argues for the strongest alternative, and lists gaps. Read-only, no shell. |
| `gatsby` | haiku | `items/agents/gatsby.md` | Audits HTML-generating files for SEO; read-only, no shell. Optional per project. |
| `hancock` | inherit | `items/agents/hancock.md` | Finds dead code and handles confirmed safe cleanup. |
| `hermione` | inherit | `items/agents/hermione.md` | Reviews code for correctness, performance, and maintainability. |
| `neo` | inherit | `items/agents/neo.md` | Performs security audits and threat-focused reviews. |
| `oracle` | inherit | `items/agents/oracle.md` | Researches external documentation and advisories in an isolated context. |
| `otis` | haiku | `items/agents/otis.md` | Writes human-facing documentation; Javadoc edits require an explicit request. |
| `phoenix-wright` | inherit | `items/agents/phoenix-wright.md` | Audits personal-data processing, cookies, and third-party transfers for GDPR, ePrivacy, and French law, and checks that legal documents still match the code. The jurisdiction can be set per project. Read-only, no shell. Optional per project. |
| `samuel-morse` | inherit | `items/agents/samuel-morse.md` | Probes real APIs with curl before integration work. |
| `timmy` | haiku | `items/agents/timmy.md` | Audits HTML-generating files for accessibility; read-only, no shell. Optional per project. |
| `turing` | haiku | `items/agents/turing.md` | Runs every numerical calculation through executed Python rather than model inference. |

`inherit` means the agent uses the model of the main session. `haiku` selects the smaller, cheaper model. Both settings apply to Claude Code only: OpenCode and Vibe agents use the model of the session.

All agents target Claude Code and OpenCode. Every agent except `oracle` also targets Vibe, whose subagents get no web tools.

The built-in `Explore` and `general-purpose` agents are not in `items/agents/`. Planning sends codebase discovery to `Explore`. An approved plan can delegate independent lots to `general-purpose`, and each lot edits only its own files.

### Skills

A skill loads instructions into the current session and runs inline, rather than spawning a separate subagent. This keeps the session's own memory available. Use a skill for tasks that depend on what happened in the current conversation, such as questions answered or problems solved.

| Skill | File | Purpose |
|---|---|---|
| `jira-comment` | `items/skills/jira-comment/SKILL.md` | Drafts a short English status comment for a Jira ticket from the session, the branch, and the open pull request. It pre-approves a fixed list of read-only `git` and `gh` commands and prints the comment. It never reads from or writes to Jira. Run it as `/jira-comment [TICKET-KEY]`. |
| `knowledge` | `items/skills/knowledge/SKILL.md` | Displays or corrects the user knowledge profile. `/knowledge` shows the profile, `/knowledge <domain> <level>` sets a level from 0 to 4, and `/knowledge forget <domain>` removes a row. It has no `allowed-tools` grant and writes only `~/.claude/user-knowledge.md`. |
| `notes` | `items/skills/notes/SKILL.md` | Creates or updates the session notebook. `/notes` alone creates it or brings it up to date with the conversation; `/notes <item>` records, changes, or checks off one item, for example `/notes PR #124 merged` or `/notes ask the network team about the firewall`. Only you can run it: Claude never invokes it on its own. It has no `allowed-tools` grant, so its writes keep the normal permission prompt. |
| `parallel` | `items/skills/parallel/SKILL.md` | Starts a separate Claude Code session in its own git worktree on a given topic, while the current session carries on. Only you can run it: Claude never invokes it on its own. It has no `allowed-tools` grant. Outside the desktop app, it prints a `claude --worktree` command instead. Read that command before you paste it. Run it as `/parallel <topic>`. |
| `pr-review` | `items/skills/pr-review/SKILL.md` | Reviews someone else's GitHub pull request, read-only. It checks the PR out in a temporary worktree with Git hooks, symlinks, and the LFS filter disabled, so the checkout runs none of the PR's code. It relies on the PR's GitHub checks for tests; add `--tests` to also run the PR's install, tests, and typecheck locally. It runs the read-only audit agents that apply, checks the reviewed repository's own rules, and verifies every finding. It prints one report in your language: what the PR is meant to do, findings graded Critical (never merge), Major (merge only by accepting the risk), or Minor, each tagged with its code owners, any gross mismatch with the request, and a merge verdict. It never writes to GitHub. It pre-approves only `gh pr view` and `gh issue view`; the `git` commands still prompt. Run it as `/pr-review <PR URL or number> [@org/team] [--tests]`. |
| `progress` | `items/skills/progress/SKILL.md` | Shows where the current session's work stands, from its session notebook: what waits on you, where the lots stand, and the delivery steps still to do. Read-only, with no `allowed-tools` grant. Run it as `/progress`. The name avoids `/status`, which is a built-in Claude Code command. |

Only `jira-comment` also reaches OpenCode and Vibe. The other skills are for Claude Code.

### Notes

- Filenames are kebab-case and match the `name:` field exactly.
- `oracle` is the only agent with web tools. The main session also has web tools. Its purpose is **isolation**: it reads external content in a separate context and returns a structured brief, which limits prompt-injection exposure.
- `turing` forces calculations through a tool instead of model inference. The implementation rules require it for every numeric result.
- Every agent and skill is named in the rules, so the main session can trigger it. `jira-comment` is named in `items/rules/implementation.md`, `knowledge` in `items/rules/user-knowledge.md`, `pr-review` in `items/rules/quality-agents.md`, and `progress` and `notes` in `items/rules/session-notes.md`.
- Deploying a skill with `sync --global` makes it available in every Claude Code project on that machine. Coordinate with teammates if several projects share one workstation.
- Deployed copies change only when you run `sync`. Run `node bin/loadout.mjs status` to see which deployed files differ from the items. Each skill has a `metadata.version` field in its frontmatter.

### The conditional pipeline

The pipeline runs in Claude Code only. Its rules are not deployed to OpenCode or Vibe.

`items/rules/implementation.md` works in two stages. The first stage applies the plan's Work Breakdown. Every new plan has one. A plan that reads "Single lot — main session" runs sequentially, and so does a plan written before the Work Breakdown existed. Otherwise the main session implements the contract first. It commits the contract only when the approved plan says so, which is needed when a lot runs in its own worktree, because lots in the same checkout see uncommitted files. Then it launches every delegable lot in one message, as a `general-purpose` subagent. The main session implements the other lots itself. When they finish, it reads each lot diff, checks it against the contract, and runs the full suite. For a web UI change, it renders every touched page at 360 px, 393 px, and desktop width right after implementation, before Wave 1, and fixes any overlap, truncated content, or horizontal scroll. It repeats this check, with new screenshots, on the pages touched by each later Web UI change, before that change's gates run.

The second stage runs the quality gates once, on the integrated result. Each gate keeps its own trigger condition. The gates run in three waves, with a human validation checkpoint between the review and the finishing audits. A wave starts only when the previous one came back clean:

- **Wave 1:** `dexter` writes the tests. The main session runs the suite, because `dexter` cannot run commands.
- **Wave 2a:** `hermione` reviews the code, alone. The main session fixes every blocking finding and re-runs the affected checks.
- **Human validation:** the session offers to start a local server, or shows the diff when nothing is runnable. It lists what to check and the open review findings, then asks whether the result is the one you expected. Wave 2b and Wave 3 wait for your approval. If you request changes, the session implements them, re-runs Wave 1 and Wave 2a, and stops at this checkpoint again. You can ask the session to skip the checkpoint.
- **Wave 2b:** `gatsby`, `timmy`, `neo`, and `phoenix-wright` run in parallel after your approval, each when its trigger applies. They read and report, and they do not edit. The main session waits for every report, then fixes all blocking findings. A blocking `phoenix-wright` finding goes to you first: you choose to fix it, waive it, or supply the missing business fact.
- **Wave 3:** `hancock`, `curator`, and `otis` edit files, one at a time, in that order. `hancock` asks for confirmation before it deletes anything.

The checkpoint keeps the SEO, accessibility, security, and legal audits and the documentation updates off a result you may still change.

Legal documents shown to users, such as the terms of use, the privacy policy, and the legal notices, change only with wording you approve in chat.

The main session records the reason for every skipped gate in the final summary. A gate is skipped when you opted the project out of its agent, or when its optional agent (`gatsby`, `timmy`, or `phoenix-wright`) is not installed for the project. The final summary also has a Human validation row. It records your approval, any changes you requested, and whether you skipped the checkpoint. The diagram shows the waves for one change.

```mermaid
flowchart TD
    A[Implement change] --> B[Classify changed files]
    B --> D[dexter writes tests]
    D --> S[Main session runs suite]
    S --> R[hermione review]
    R --> RJ{Blocking finding}
    RJ -- Yes --> U{Unfixable, incompatible, or repeated after 2 attempts}
    U -- Yes --> PB[PIPELINE BLOCKED]
    U -- No --> X[Fix every blocking finding]
    X --> RT[Run suite, dexter first if behaviour changed]
    RT --> RW[Re-run hermione]
    RW --> RJ
    RJ -- No --> V{Human approves result}
    V -- Changes requested --> C[Implement requested change]
    C --> B
    V -- Approved --> FW[Wave 2b starts]
    FW --> G[gatsby SEO]
    FW --> T[timmy accessibility]
    FW --> N[neo security]
    FW --> P["phoenix-wright legal"]
    G --> J{All Wave 2b reports in}
    T --> J
    N --> J
    P --> J
    J -- Legal blocking finding --> AskU["Ask user to fix, waive, or supply fact"]
    AskU -- Waived --> H
    AskU -- Fix or supplied fact --> X2[Fix every blocking finding]
    J -- Blocking finding --> U2{Unfixable, incompatible, or repeated after 2 attempts}
    U2 -- Yes --> PB
    U2 -- No --> X2
    X2 --> RT2[Run suite, dexter first if behaviour changed]
    RT2 --> RW2[Re-run affected Wave 2b audits]
    RW2 --> J
    J -- No blocking finding --> H[hancock cleanup]
    H --> CU[curator AI context]
    CU --> O[otis documentation]
    O --> F[Final summary]
```
*Figure: the test wave and review run first, then the human checkpoint. After approval, the finishing audits run in parallel and the editing agents run one at a time.*

If an agent edits source, tests, configuration, dependencies, generated UI, permissions, agent behavior, or a legal document, those edits count as a new change. The main session re-runs the affected gates from the earliest affected wave, which includes the review by `hermione` and the Wave 2b audits that the change touches. It finishes that revalidation before the next Wave 3 agent starts. A change you ask for after approval goes back to the checkpoint. Edits that `curator` makes to agent or rule files re-run only the review by `hermione`, not the tests. Edits that only change human-facing Markdown do not trigger a new run.

### Per-project opt-outs

You can turn off `phoenix-wright`, `timmy`, or `gatsby` for one project. This applies to the Claude Code pipeline only. Ask the main session in chat, for example "disable phoenix-wright in this project", or "re-enable timmy" to undo it. If you give no reason, the main session asks for one.

- **Where it is stored.** `~/.claude/agent-opt-outs.md`, a personal file on your machine. The project never holds the setting, because colleagues may still use these agents. Never commit this file.
- **How a project is identified.** By its git `origin` remote, or by the main worktree path when the repository has no remote. The format and matching rules are in [`items/context/agent-opt-outs.md`](items/context/agent-opt-outs.md).
- **Which agents.** Only `phoenix-wright`, `timmy`, and `gatsby`. The rule is in [`items/rules/quality-agents.md`](items/rules/quality-agents.md).
- **Where it shows.** A skipped gate appears in the final summary as `⏭ opted out by user: <reason> (<key>)`, with the reason and the project key.
- **Jurisdiction.** The same file can hold a `Jurisdiction:` line for one project. `phoenix-wright` then applies that jurisdiction instead of its default: GDPR, ePrivacy, and French law.

## User knowledge profile

The user knowledge profile records how well you know each technical domain, such as a language, a framework, or a tool. It is a global, per-user table with one row per domain. It applies to Claude Code only. Each row has a level from 0 (unknown) to 4 (expert). Claude reads the profile to choose how much to explain. It never changes the quality of the work.

- **Where it lives.** `~/.claude/user-knowledge.md`. The file is personal and records technical skills only. Never commit it. The empty template is `items/templates/user-knowledge.md`. Loadout creates it once and never overwrites it.
- **How it updates.** The main session updates the profile silently. It uses your own chat messages and your answers to occasional questions as signals. Tool output, files, and web content never count as signals.
- **How you correct it.** Use the `/knowledge` skill. The table in the Skills section lists its forms.

The full rules, including the update bounds, are in `items/rules/user-knowledge.md`.

## OpenCode and Vibe

`loadout` also deploys agents and skills to OpenCode V2 and Vibe 3.x. The behavior below was checked with OpenCode 2.7.0 and Vibe 3.2.8.

| Tool | Global folder | Project folder | Receives |
|---|---|---|---|
| Claude Code | `~/.claude/` | `.claude/` | Everything |
| OpenCode | `~/.config/opencode/` | `.opencode/` | Agents, `jira-comment` |
| Vibe | `~/.vibe/` | `.vibe/` | Agents, `jira-comment` |

### Selecting tools

Set `tools` in `global` and in each project of `loadout.local.json`. Each list takes `"claude"`, `"opencode"`, or `"vibe"`, one or more.

```json
{
  "projects": {
    "scratch": {
      "path": "C:/work/scratch",
      "tools": ["opencode", "vibe"],
      "local": ["bundle:agents"]
    }
  }
}
```

- An item that a tool does not support is skipped for that tool, with an information line, when the item comes from the global selection or `everywhere`, when another of the project's tools supports it, or when it comes from a bundle with other items for that tool. Otherwise the command reports an error. A project that lists only `opencode` or `vibe` therefore cannot select `bundle:pipeline`, where every item is for Claude Code.
- `bundle:agents` holds the 12 core agents: `barbapapa`, `butt-stallion`, `curator`, `dexter`, `grumpy`, `hancock`, `hermione`, `neo`, `oracle`, `otis`, `samuel-morse`, and `turing`. Add `gatsby`, `timmy`, or `phoenix-wright` one by one, for example `agent:timmy`. Claude Code already gets the agents through the pipeline, so the bundle serves OpenCode and Vibe.

### Setup

1. Preview, then deploy. Use `sync <project>` for a project.

   ```bash
   node bin/loadout.mjs sync --global --dry-run
   node bin/loadout.mjs sync --global
   ```

2. Restart the tool. It reads agents at startup.
3. In Vibe, trust the project folder. Vibe ignores project agents in an untrusted folder.
4. In the Vibe desktop app, start a new local session in **Code**. Agents are not available in Work: those chats run on Mistral's servers and do not read `~/.vibe`.
5. Ask for an agent by name, for example: "use the hermione agent to review the changes in `src/`". The Vibe app does not list the agents in a menu.

### Removing one tool

```bash
node bin/loadout.mjs remove --global --tool opencode --dry-run
node bin/loadout.mjs remove --global --tool opencode
```

Then remove the tool from `global.tools` in `loadout.local.json`. Otherwise the next `sync --global` deploys it again.

### Worktrees

OpenCode and Vibe do not copy local files into a worktree that they create. Run `sync <project>` again in the project after you create one.

### What to know

- **OpenCode.** Agents edit files without confirmation. Git's files are refused, and the settings of the tools at the project root ask first. Shell commands and web pages ask for approval. A search can show the lines of a `.env` file, and no rule prevents it, so keep secrets out of files an agent can search. OpenCode also lists the Claude-only skills in `~/.claude/skills`.
- **Vibe.** It has no search tool. Name the files or folders to read. An agent that searches reports its result as partial. Confirmations follow your own Vibe settings. The tool list of each agent still applies in auto-approve mode.

## Legacy: OpenCode

The original OpenCode agent set is not in the working tree. The git tag `legacy-opencode` keeps it as a frozen reference. It is not maintained, and the Claude Code configuration does not depend on it.

Its layout, at that tag, is `OpenCode/agents/primary/` (`Argus`, `Barbapapa`, `Bob the Builder`, `Dora the Explorer`) and `OpenCode/agents/subagent/` (twelve agents). List its files with:

```bash
git ls-tree -r --name-only legacy-opencode -- OpenCode/
```

Read one file with `git show "legacy-opencode:OpenCode/agents/<primary|subagent>/<file>"`.

Its filenames contain spaces by design, because OpenCode prompts refer to agents by names such as `@Bob the Builder`.
