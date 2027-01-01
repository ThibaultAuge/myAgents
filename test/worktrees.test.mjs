import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { ALPHA, createLoadout, createSpace, declare, exists, itemText, read, write, writeItem } from "./helpers.mjs";

const HOOK = ".git/hooks/post-checkout";
const OWN_INCLUDE = { ".worktreeinclude": ".env\n" };

/** A project with one commit, and one local agent selected for it. */
function setup(t, files = { "README.md": "App\n" }) {
  const space = createSpace(t);
  const app = space.project("app", files);
  const loadout = createLoadout(space, { local: { projects: { app: declare(app, { local: ["agent:alpha"] }) } } });
  return {
    space,
    app,
    loadout,
    addWorktree(name) {
      const dir = path.join(space.dir, name);
      space.git(app, "worktree", "add", "-q", dir, "-b", name);
      return dir;
    },
  };
}

/** Verifies that an existing worktree receives local files, then their updates and removal */
test("an existing worktree receives, refreshes, and loses the local files", (t) => {
  const { space, app, loadout, addWorktree } = setup(t);
  const feature = addWorktree("feature");

  loadout.ok("sync");
  assert.equal(read(feature, ALPHA), itemText("agent:alpha"));
  assert.deepEqual(space.gitStatus(feature), []);

  writeItem(loadout.root, "agent:alpha", "Version 2");
  loadout.ok("sync");
  for (const checkout of [app, feature]) {
    assert.equal(read(checkout, ALPHA), itemText("agent:alpha", "Version 2"));
  }

  loadout.ok("remove", "app");
  for (const checkout of [app, feature]) {
    assert.equal(exists(checkout, ALPHA), false);
    assert.equal(exists(checkout, ".worktreeinclude"), false);
  }
});

/** Verifies that a local file edited inside a worktree is never silently overwritten */
test("a file modified in a worktree is a conflict", (t) => {
  const { loadout, addWorktree } = setup(t);
  const feature = addWorktree("feature");
  loadout.ok("sync");
  write(path.join(feature, ALPHA), "Edited\n");

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(out, /CONFLICT \[feature\] .*alpha\.md: modified since/);
  assert.equal(read(feature, ALPHA), "Edited\n");
});

/** Verifies that .worktreeinclude lists the local files and is itself invisible to git */
test(".worktreeinclude lists the local files and stays out of git status", (t) => {
  const { space, app, loadout } = setup(t);

  loadout.ok("sync");

  assert.match(read(app, ".worktreeinclude"), /^\/\.claude\/agents\/alpha\.md$/m);
  assert.deepEqual(space.gitStatus(app), []);
  assert.equal(exists(app, HOOK), false, "no hook is needed");
});

/** Verifies that the lines a user wrote in an uncommitted .worktreeinclude are kept */
test("an uncommitted .worktreeinclude keeps the user's lines", (t) => {
  const { app, loadout } = setup(t);
  write(path.join(app, ".worktreeinclude"), ".env\n");

  loadout.ok("sync");
  assert.match(read(app, ".worktreeinclude"), /^\.env\n[\s\S]*alpha\.md/);

  loadout.ok("remove", "app");
  assert.equal(read(app, ".worktreeinclude"), ".env\n");
});

/** Verifies that a hook feeds new worktrees when the project commits its .worktreeinclude */
test("a project with its own .worktreeinclude gets a hook that fills new worktrees", (t) => {
  const { space, app, loadout, addWorktree } = setup(t, OWN_INCLUDE);

  loadout.ok("sync");
  assert.ok(exists(app, HOOK));
  assert.equal(read(app, ".worktreeinclude"), ".env\n", "the committed file is not modified");
  assert.deepEqual(space.gitStatus(app), []);

  const feature = addWorktree("feature");
  assert.ok(exists(feature, ALPHA), "git must run the hook, which has to be executable on POSIX");
  assert.equal(read(feature, ALPHA), itemText("agent:alpha"));
  assert.deepEqual(space.gitStatus(feature), []);

  loadout.ok("remove", "app");
  assert.equal(exists(app, HOOK), false);
});

/** Verifies that a custom hooks folder gives a warning and no hook */
test("a custom core.hooksPath gives a warning and is left untouched", (t) => {
  const { space, app, loadout } = setup(t, { ...OWN_INCLUDE, ".husky/pre-commit": "#!/bin/sh\n" });
  space.git(app, "config", "core.hooksPath", ".husky");

  const out = loadout.ok("sync");

  assert.match(out, /warning .*core\.hooksPath is customized.*run sync/);
  assert.equal(exists(app, HOOK), false);
  assert.equal(exists(app, ".husky/post-checkout"), false);
  assert.ok(exists(app, ALPHA), "the local files are still deployed");
});

/** Verifies that an existing post-checkout hook gives a warning and is never changed */
test("an existing post-checkout hook gives a warning and is left untouched", (t) => {
  const { app, loadout } = setup(t, OWN_INCLUDE);
  const own = "#!/bin/sh\necho mine\n";
  write(path.join(app, HOOK), own);

  assert.match(loadout.ok("sync"), /warning .*post-checkout hook already exists.*run sync/);
  assert.equal(read(app, HOOK), own);

  loadout.ok("remove", "app");
  assert.equal(read(app, HOOK), own);
});
