import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, BETA, createLoadout, createSpace, declare, exists, itemText, projectState, read, section, write, writeItem,
} from "./helpers.mjs";

/** One declared project, named "app". `files` are committed in it. */
function setup(t, selection = { local: ["agent:alpha"] }, files) {
  const space = createSpace(t);
  const app = space.project("app", files);
  const select = (value) => ({ projects: { app: declare(app, value) } });
  const loadout = createLoadout(space, { local: select(selection) });
  return { space, app, loadout, reselect: (value) => loadout.setLocal(select(value)) };
}

// --- .gitignore ----------------------------------------------------------------------------------

/** Verifies that a local item the project's .gitignore would reveal is refused, even forced */
test("a .gitignore negation over a local item is a conflict", (t) => {
  const { app, loadout } = setup(t);
  write(path.join(app, ".gitignore"), "!.claude/**\n");
  const before = projectState(app);

  for (const args of [["sync"], ["sync", "--force"]]) {
    const { code, out } = loadout.run(...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(out, /CONFLICT .*alpha\.md: local item, but \.gitignore makes it visible to git/);
    assert.deepEqual(projectState(app), before);
  }
});

/** Verifies that revealing only .worktreeinclude gives a warning and still deploys */
test("a .gitignore negation over .worktreeinclude is a warning", (t) => {
  const { app, loadout } = setup(t);
  write(path.join(app, ".gitignore"), "!.worktreeinclude\n");

  assert.match(loadout.ok("sync"), /warning .*\.worktreeinclude: \.gitignore makes it visible to git.*do not commit it/);

  assert.ok(exists(app, ALPHA));
});

/** Verifies that a file git ignores in a shared skill is refused, system files aside */
test("a git-ignored file inside a shared skill is refused", (t) => {
  const { app, loadout } = setup(t, { shared: ["skill:writer"] });
  write(path.join(loadout.root, ".gitignore"), "loadout.local.json\n*.bak\n");
  loadout.publish();
  const skill = path.join(loadout.root, "items", "skills", "writer");
  write(path.join(skill, "notes.bak"), "Never committed\n");

  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*uncommitted changes/);
  assert.equal(exists(app, ".claude"), false);

  fs.rmSync(path.join(skill, "notes.bak"));
  write(path.join(skill, ".DS_Store"), "System\n");
  loadout.ok("sync");
  assert.deepEqual(fs.readdirSync(path.join(app, ".claude/skills/writer")), ["SKILL.md"]);
});

/** Verifies that a local item the project has since committed is left to the project */
test("a local item committed by the project stays once deselected", (t) => {
  const { space, app, loadout, reselect } = setup(t);
  loadout.ok("sync");
  space.git(app, "add", "-f", ALPHA);
  space.git(app, "commit", "-q", "-m", "Adopt the agent");

  reselect({ local: [] });
  loadout.ok("sync");

  assert.equal(read(app, ALPHA), itemText("agent:alpha"));
  assert.deepEqual(space.gitStatus(app), []);
});

// --- Line endings --------------------------------------------------------------------------------

/** Verifies that a change of line endings is not taken for an edit of the user */
test("a deployed file converted to CRLF is updated without a conflict", (t) => {
  const { app, loadout } = setup(t);
  loadout.ok("sync");
  write(path.join(app, ALPHA), itemText("agent:alpha").replaceAll("\n", "\r\n"));
  writeItem(loadout.root, "agent:alpha", "Version 2");

  loadout.ok("sync");

  assert.equal(read(app, ALPHA), itemText("agent:alpha", "Version 2"));
});

/** Verifies that an exclude block saved with CRLF is replaced, not duplicated */
test("an exclude block with CRLF markers is still recognized", (t) => {
  const { space, app, loadout, reselect } = setup(t);
  loadout.ok("sync");
  const file = path.join(app, ".git", "info", "exclude");
  write(file, read(file).replaceAll("\n", "\r\n"));

  reselect({ local: ["agent:alpha", "agent:beta"] });
  loadout.ok("sync");

  assert.equal(read(file).match(/# >>> loadout:private/g).length, 1);
  assert.ok(exists(app, BETA));
  assert.deepEqual(space.gitStatus(app), []);

  loadout.ok("remove", "app");
  assert.doesNotMatch(read(file), /loadout/);
});

// --- Setup changes in the output -----------------------------------------------------------------

const EXCLUDE = /^ {2}setup +.*exclude \(.+\)$/m;
const INCLUDE = /^ {2}setup +.*\.worktreeinclude \(.+\)$/m;
const HOOK = /^ {2}setup +.*post-checkout \(.+\)$/m;

/** Verifies that changes to exclude and .worktreeinclude are announced before they are made */
test("--dry-run and status list the exclude and .worktreeinclude changes", (t) => {
  const { loadout } = setup(t);
  for (const args of [["sync", "--dry-run"], ["status"]]) {
    const out = section(loadout.ok(...args), "app");
    assert.match(out, EXCLUDE);
    assert.match(out, INCLUDE);
    assert.doesNotMatch(out, HOOK);
  }
  loadout.ok("sync");
  assert.doesNotMatch(loadout.ok("status"), /^ {2}setup /m, "nothing is left to set up");
});

/** Verifies that installing and removing the git hook is announced before it is done */
test("--dry-run and status list the hook changes", (t) => {
  const { loadout } = setup(t, undefined, { ".worktreeinclude": ".env\n" });
  for (const args of [["sync", "--dry-run"], ["status"]]) {
    const out = section(loadout.ok(...args), "app");
    assert.match(out, HOOK);
    assert.doesNotMatch(out, INCLUDE);
  }
  loadout.ok("sync");
  assert.match(loadout.ok("remove", "app", "--dry-run"), HOOK);
});

/** Verifies that status reveals an exclude block deleted by hand, and that sync repairs it */
test("status reports an exclude block deleted by hand", (t) => {
  const { space, app, loadout } = setup(t);
  loadout.ok("sync");
  write(path.join(app, ".git", "info", "exclude"), "");

  assert.match(section(loadout.ok("status"), "app"), EXCLUDE);

  loadout.ok("sync");
  assert.deepEqual(space.gitStatus(app), []);
});

/** Verifies that a line added after the loadout block cannot silently reveal local files */
test("a negation after the exclude block is a conflict", (t) => {
  const { app, loadout } = setup(t);
  loadout.ok("sync");
  fs.appendFileSync(path.join(app, ".git", "info", "exclude"), "!.claude/**\n");

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*alpha\.md: local item, but .*exclude makes it visible to git/);
});
