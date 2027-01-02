import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, backupOf, createLoadout, createSpace, declare, exists, homeState, itemText, projectState, read, write, writeItem,
} from "./helpers.mjs";

const LOCAL = { local: ["agent:alpha"] };
const LOCK = ".loadout/private.lock.json";

/** A project with one commit and a linked worktree named "feature". */
function setup(t) {
  const space = createSpace(t);
  const app = space.project("app", { "README.md": "App\n" });
  const feature = path.join(space.dir, "feature");
  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");
  const select = (value, dir = app) => ({ projects: { app: declare(dir, { ...value, repo: "github.com/acme/app" }) } });
  const loadout = createLoadout(space, { local: select(LOCAL) });
  return { space, app, feature, loadout, reselect: (...args) => loadout.setLocal(select(...args)) };
}

/** Verifies that an item changing mode leaves no stray copy in the other worktree */
test("an item moves between local and shared with a worktree", (t) => {
  const { space, app, feature, loadout, reselect } = setup(t);
  loadout.publish();
  loadout.ok("sync");
  assert.ok(exists(feature, ALPHA));

  reselect({ shared: ["agent:alpha"] });
  loadout.ok("sync");
  assert.deepEqual(space.gitStatus(app), [`?? ${ALPHA}`, `?? ${LOCK}`]);
  assert.equal(exists(feature, ALPHA), false, "git brings shared files to the other worktrees");
  assert.deepEqual(space.gitStatus(feature), []);

  reselect(LOCAL);
  loadout.ok("sync");
  assert.equal(exists(app, LOCK), false);
  for (const checkout of [app, feature]) {
    assert.equal(read(checkout, ALPHA), itemText("agent:alpha"));
    assert.deepEqual(space.gitStatus(checkout), []);
  }
});

/** Verifies that a project can be declared through one of its linked worktrees */
test("the configured path can be a linked worktree", (t) => {
  const { space, app, feature, loadout, reselect } = setup(t);
  reselect(LOCAL, feature);

  loadout.ok("sync");
  writeItem(loadout.root, "agent:alpha", "Version 2");
  loadout.ok("sync");
  for (const checkout of [app, feature]) {
    assert.equal(read(checkout, ALPHA), itemText("agent:alpha", "Version 2"));
    assert.deepEqual(space.gitStatus(checkout), []);
  }
  assert.match(loadout.ok("sync"), /Nothing to change/);

  loadout.ok("remove", "app");
  for (const checkout of [app, feature]) assert.equal(exists(checkout, ALPHA), false);
});

/** Verifies that a file committed on another worktree's branch is never overwritten */
test("a file tracked only in another worktree is left alone with a warning", (t) => {
  const { space, app, feature, loadout } = setup(t);
  write(path.join(feature, ALPHA), "Team version\n");
  space.git(feature, "add", "-A");
  space.git(feature, "commit", "-q", "-m", "Add the agent");

  assert.match(loadout.ok("sync"), /warning +\[feature\] .*alpha\.md is tracked by git there, left alone/);

  assert.equal(read(app, ALPHA), itemText("agent:alpha"));
  assert.equal(read(feature, ALPHA), "Team version\n");
  assert.deepEqual(space.gitStatus(feature), []);
});

/** Verifies that a worktree reading the main checkout's folder through a link is left alone */
test("a worktree whose .claude links to the main checkout gives a warning", (t) => {
  const { app, feature, loadout } = setup(t);
  fs.mkdirSync(path.join(app, ".claude"));
  fs.symlinkSync(path.join(app, ".claude"), path.join(feature, ".claude"), "junction");

  assert.match(loadout.ok("sync"), /warning +\[feature\] \.claude is the same folder through a link, left alone/);

  assert.equal(read(app, ALPHA), itemText("agent:alpha"));
  assert.ok(fs.lstatSync(path.join(feature, ".claude")).isSymbolicLink());
});

/** Verifies that restore does not bring back the folder of a worktree deleted since the run */
test("restore skips a worktree that was deleted", (t) => {
  const { space, app, feature, loadout } = setup(t);
  const state = () => ({ home: homeState(space.home), app: projectState(app) });
  const before = state();
  const backup = backupOf(loadout.ok("sync"));
  space.git(app, "worktree", "remove", "--force", feature);

  const out = loadout.ok("restore", backup);

  assert.match(out, /skipped .*feature: this worktree no longer exists/);
  assert.equal(fs.existsSync(feature), false);
  assert.deepEqual(state(), before);
});

/** Verifies that a .gitignore present on another branch only is taken into account */
test("a .gitignore negation in another worktree is a conflict", (t) => {
  const { app, feature, loadout } = setup(t);
  write(path.join(feature, ".gitignore"), "!.claude/**\n");

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(out, /CONFLICT \[feature\] .*alpha\.md: local item, but \.gitignore makes it visible/);
  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that the internal git folder of a submodule is not taken for a worktree */
test("a submodule can be a project", (t) => {
  const space = createSpace(t);
  const library = space.project("library", { "README.md": "Library\n" });
  const parent = space.project("parent", { "README.md": "Parent\n" });
  space.git(parent, "-c", "protocol.file.allow=always", "submodule", "add", "-q", library.replaceAll("\\", "/"), "lib");
  const lib = path.join(parent, "lib");
  const loadout = createLoadout(space, {
    local: { projects: { lib: { path: lib, tools: ["claude"], local: ["agent:alpha"] } } },
  });

  loadout.ok("sync");

  assert.equal(read(lib, ALPHA), itemText("agent:alpha"));
  assert.deepEqual(space.gitStatus(lib), []);
  assert.equal(exists(parent, ".git", "modules", "lib", ALPHA), false);
});
