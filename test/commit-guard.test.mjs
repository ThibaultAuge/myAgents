import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, BETA, createLoadout, createSpace, declare, exists, itemText, read, writeItem, writeJson,
} from "./helpers.mjs";

const LOCK = ".loadout/private.lock.json";

/** A published loadout repository with one shared agent selected for the project "app". */
function setup(t) {
  const space = createSpace(t);
  const app = space.project("app");
  const select = (...shared) => ({ projects: { app: declare(app, { shared }) } });
  const loadout = createLoadout(space, { local: select("agent:alpha") }).publish();
  return {
    space,
    app,
    loadout,
    head: () => space.git(loadout.root, "rev-parse", "HEAD"),
    /** Pretends that a colleague deployed from `commit`, and selects one more item to deploy. */
    deployedFrom(commit) {
      const lock = JSON.parse(read(app, LOCK));
      writeJson(path.join(app, LOCK), { ...lock, commit });
      loadout.setLocal(select("agent:alpha", "agent:beta"));
    },
  };
}

/** Requires a refusal that --force does not lift. */
function assertAlwaysRefused(loadout, pattern) {
  for (const args of [["sync"], ["sync", "--force"]]) {
    const { code, out } = loadout.run(...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(out, pattern);
  }
}

/** Verifies that a commit that colleagues cannot fetch is never deployed as shared */
test("an unpushed commit is refused until it is pushed", (t) => {
  const { app, loadout } = setup(t);
  writeItem(loadout.root, "agent:alpha", "Version 2");
  loadout.commit();

  assertAlwaysRefused(loadout, /CONFLICT .*remote main branch/);
  assert.equal(exists(app, ALPHA), false);

  loadout.push();
  loadout.ok("sync");
  assert.equal(read(app, ALPHA), itemText("agent:alpha", "Version 2"));
});

/** Verifies that uncommitted changes in items/ block a shared deployment */
test("uncommitted changes in items/ are refused", (t) => {
  const { app, loadout } = setup(t);
  writeItem(loadout.root, "agent:alpha", "Draft");

  assertAlwaysRefused(loadout, /CONFLICT .*uncommitted changes/);

  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that an outdated clone cannot bring a shared item back to an older version */
test("a clone behind the deployed commit is refused", (t) => {
  const { space, app, loadout } = setup(t);
  writeItem(loadout.root, "agent:alpha", "Version 2");
  loadout.commit();
  loadout.push();
  loadout.ok("sync");
  space.git(loadout.root, "reset", "-q", "--hard", "HEAD~1");

  assertAlwaysRefused(loadout, /CONFLICT .*newer commit: pull first/);

  assert.equal(read(app, ALPHA), itemText("agent:alpha", "Version 2"));
});

/** Verifies that an unknown deployed commit is refused, then accepted with --force */
test("an unknown deployed commit needs --force", (t) => {
  const { app, loadout, head, deployedFrom } = setup(t);
  loadout.ok("sync");
  deployedFrom("f".repeat(40));

  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*unknown here: pull first/);
  assert.equal(exists(app, BETA), false);

  loadout.ok("sync", "--force");
  assert.ok(exists(app, BETA));
  assert.equal(JSON.parse(read(app, LOCK)).commit, head());
});

/** Verifies that a diverged deployed commit is refused, then accepted with --force */
test("a diverged deployed commit needs --force", (t) => {
  const { space, app, loadout, head, deployedFrom } = setup(t);
  loadout.ok("sync");
  // Same files, no common history: neither commit is an ancestor of the other.
  deployedFrom(space.git(loadout.root, "commit-tree", "HEAD^{tree}", "-m", "Elsewhere"));

  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*diverged/);
  assert.equal(exists(app, BETA), false);

  loadout.ok("sync", "--force");
  assert.ok(exists(app, BETA));
  assert.equal(JSON.parse(read(app, LOCK)).commit, head());
});

/** Verifies that local items deploy from a repository that was never pushed or committed */
test("local items do not need a published commit", (t) => {
  const space = createSpace(t);
  const app = space.project("app");
  const loadout = createLoadout(space, { local: { projects: { app: declare(app, { local: ["agent:alpha"] }) } } });
  loadout.ok("sync");
  assert.ok(exists(app, ALPHA));
});
