import assert from "node:assert/strict";
import { test } from "node:test";
import { ALPHA, BETA, createLoadout, createSpace, declare, exists, itemText, read, writeItem } from "./helpers.mjs";

/** Two loadout repositories, "private" and "work", that serve the same project. */
function setup(t, privateItems, workItems) {
  const space = createSpace(t);
  const app = space.project("app");
  const source = (name, local) =>
    createLoadout(space, { source: name, local: { projects: { app: declare(app, { local }) } } });
  return { space, app, mine: source("private", privateItems), work: source("work", workItems) };
}

/** Verifies that two sources deploy to one project without disturbing each other */
test("two sources coexist in one project", (t) => {
  const { space, app, mine, work } = setup(t, ["agent:alpha"], ["agent:beta"]);

  mine.ok("sync");
  work.ok("sync");

  assert.ok(exists(app, ALPHA));
  assert.ok(exists(app, BETA));
  for (const file of [".git/info/exclude", ".worktreeinclude"]) {
    const text = read(app, file);
    assert.match(text, /# >>> loadout:private\n\/\.claude\/agents\/alpha\.md\n/, file);
    assert.match(text, /# >>> loadout:work\n\/\.claude\/agents\/beta\.md\n/, file);
  }
  assert.deepEqual(space.gitStatus(app), []);
  assert.match(mine.ok("sync"), /Nothing to change/);
  assert.match(work.ok("sync"), /Nothing to change/);
});

/** Verifies that the second source cannot take an item over, even forced */
test("the same item from two sources is refused, even with --force", (t) => {
  const { app, mine, work } = setup(t, ["agent:alpha"], ["agent:alpha"]);
  writeItem(work.root, "agent:alpha", "Work version");
  mine.ok("sync");

  for (const args of [["sync"], ["sync", "--force"]]) {
    const { code, out } = work.run(...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(out, /CONFLICT .*alpha\.md: already deployed by "private"/);
    assert.equal(read(app, ALPHA), itemText("agent:alpha"));
  }
});

/** Verifies that the same global item from two sources is refused too */
test("the same global item from two sources is refused", (t) => {
  const space = createSpace(t);
  const local = { global: { tools: ["claude"], use: ["agent:alpha"] } };
  createLoadout(space, { local }).ok("sync");

  const { code, out } = createLoadout(space, { source: "work", local }).run("sync", "--force");

  assert.equal(code, 1);
  assert.match(out, /already deployed by "private"/);
});

/** Verifies that removing one source keeps what the other one deployed */
test("removing one source keeps the files of the other", (t) => {
  const { space, app, mine, work } = setup(t, ["agent:alpha"], ["agent:beta"]);
  mine.ok("sync");
  work.ok("sync");

  mine.ok("remove", "app");

  assert.equal(exists(app, ALPHA), false);
  assert.ok(exists(app, BETA));
  assert.doesNotMatch(read(app, ".worktreeinclude"), /loadout:private/);
  assert.deepEqual(space.gitStatus(app), []);
});

/**
 * Verifies that a removed source leaves no block in the exclude file
 * while another source still uses the project.
 */
test("removing one source removes its exclude block", (t) => {
  const { app, mine, work } = setup(t, ["agent:alpha"], ["agent:beta"]);
  mine.ok("sync");
  work.ok("sync");

  mine.ok("remove", "app");

  assert.doesNotMatch(read(app, ".git/info/exclude"), /loadout:private/);
});
