import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ALPHA, createLoadout, createSpace, declare, exists, filesUnder, homeState, projectState, read, write } from "./helpers.mjs";

const TOOLS = ["claude", "opencode", "vibe"];
const ITEMS = { "agent:alpha": { targets: TOOLS }, "skill:writer": { targets: TOOLS }, "rule:base": {} };

/** A loadout whose agent lists its tools, as OpenCode and Vibe require. */
function createToolsLoadout(space, local) {
  const loadout = createLoadout(space, { items: ITEMS, local });
  const text = "---\nname: alpha\ndescription: Fixture item\ntools: Read\n---\nVersion 1\n";
  write(path.join(loadout.root, "items", "agents", "alpha.md"), text);
  return loadout;
}

/** Verifies that one project can use the three tools, hidden from git and stable over syncs */
test("a project with three tools gets the files of each, invisible to git", (t) => {
  const space = createSpace(t);
  const app = space.project("app");
  const selection = { tools: TOOLS, local: Object.keys(ITEMS) };
  const loadout = createToolsLoadout(space, { projects: { app: declare(app, selection) } });

  const out = loadout.ok("sync");

  for (const tool of ["opencode", "vibe"]) assert.match(out, new RegExp(`skipped, no support for ${tool}: rule:base`));
  assert.deepEqual(filesUnder(app).filter((rel) => !rel.startsWith(".git/")), [
    ".claude/agents/alpha.md",
    ".claude/rules/base.md",
    ".claude/skills/writer/SKILL.md",
    ".opencode/agents/alpha.md",
    ".opencode/skills/writer/SKILL.md",
    ".vibe/agents/alpha.toml",
    ".vibe/skills/writer/SKILL.md",
    ".worktreeinclude",
  ]);
  assert.deepEqual(space.gitStatus(app), []);

  const before = projectState(app);
  assert.match(loadout.ok("sync"), /Nothing to change/);
  assert.deepEqual(projectState(app), before);
});

/** Verifies that linking one tool's folder in a worktree does not deprive it of the others */
test("a worktree with a linked .claude still gets the other tools", (t) => {
  const space = createSpace(t);
  const app = space.project("app");
  const feature = path.join(space.dir, "feature");
  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");
  fs.mkdirSync(path.join(app, ".claude"));
  fs.symlinkSync(path.join(app, ".claude"), path.join(feature, ".claude"), "junction");
  const loadout = createToolsLoadout(space, { projects: { app: declare(app, { tools: TOOLS, local: ["agent:alpha"] }) } });

  loadout.ok("sync");
  assert.ok(exists(feature, ".opencode/agents/alpha.md"));
  assert.ok(exists(feature, ".vibe/agents/alpha.toml"));

  loadout.ok("remove", "app");
  assert.equal(exists(feature, ".opencode/agents/alpha.md"), false);
  assert.ok(fs.lstatSync(path.join(feature, ".claude")).isSymbolicLink());
});

/** Verifies that one tool can be cleaned up globally while the others stay deployed */
test("remove --global --tool removes the files of that tool only", (t) => {
  const space = createSpace(t);
  const { home } = space;
  const loadout = createToolsLoadout(space, { global: { tools: TOOLS, use: ["agent:alpha"] } });
  loadout.ok("sync");
  const files = { claude: ALPHA, opencode: ".config/opencode/agents/alpha.md", vibe: ".vibe/agents/alpha.toml" };
  for (const rel of Object.values(files)) assert.ok(exists(home, rel), rel);

  const before = homeState(home);
  const refusals = [
    [["--tool", "opencode"], /--tool goes with --global/],
    [["app", "--global", "--tool", "opencode"], /--tool goes with --global, without a project/],
    [["--global", "--tool", "cursor"], /Unknown tool: cursor/],
  ];
  for (const [args, pattern] of refusals) {
    const { code, out } = loadout.run("remove", ...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(out, pattern);
  }
  assert.deepEqual(homeState(home), before, "a refused command changes nothing");

  loadout.ok("remove", "--global", "--tool", "opencode");

  assert.equal(exists(home, files.opencode), false);
  for (const tool of ["claude", "vibe"]) assert.equal(read(home, files[tool]), before[files[tool]], tool);
  const registry = JSON.parse(read(home, ".loadout/private.lock.json"));
  assert.deepEqual(Object.keys(registry.files).sort(), [files.claude, files.vibe]);
});
