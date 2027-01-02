import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, BETA, backupsIn, createLoadout, createSpace, declare, exists, homeState, itemText, projectState, read, section, write,
} from "./helpers.mjs";

const LOCK = ".loadout/private.lock.json";
const readLock = (project) => JSON.parse(read(project, LOCK));
const exclude = (project) => read(project, ".git/info/exclude");

/** One declared project, named "app". `files` are committed in it. */
function setup(t, selection, files) {
  const space = createSpace(t);
  const app = space.project("app", files);
  const select = (value) => ({ projects: { app: declare(app, value) } });
  const loadout = createLoadout(space, { local: select(selection) });
  return { space, app, loadout, reselect: (value) => loadout.setLocal(select(value)) };
}

/** Verifies that a conflict in one project does not stop the next one, yet fails the run */
test("one blocked project does not block the others", (t) => {
  const space = createSpace(t);
  const [first, second] = ["first", "second"].map((name) => space.project(name));
  const loadout = createLoadout(space, {
    local: {
      projects: { first: declare(first, { local: ["agent:alpha"] }), second: declare(second, { local: ["agent:alpha"] }) },
    },
  });
  write(path.join(first, ALPHA), "Mine\n");

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(section(out, "first"), /CONFLICT/);
  assert.doesNotMatch(section(out, "second"), /CONFLICT/);
  assert.equal(read(first, ALPHA), "Mine\n");
  assert.equal(read(second, ALPHA), itemText("agent:alpha"));
});

/** Verifies that --dry-run shows the changes but writes nothing at all */
test("--dry-run writes nothing", (t) => {
  const space = createSpace(t);
  const app = space.project("app");
  const loadout = createLoadout(space, {
    local: {
      global: { tools: ["claude"], use: ["agent:alpha", "template:profile"] },
      projects: { app: declare(app, { local: ["agent:alpha"] }) },
    },
  });
  const before = { home: homeState(space.home), app: projectState(app) };

  const out = loadout.ok("sync", "--dry-run");

  assert.match(section(out, "app"), /created +\.claude\/agents\/alpha\.md/);
  assert.deepEqual({ home: homeState(space.home), app: projectState(app) }, before);
  assert.deepEqual(backupsIn(space.home), []);
});

/** Verifies that naming a project deploys that project only */
test("a named project is synced alone", (t) => {
  const space = createSpace(t);
  const [first, second] = ["first", "second"].map((name) => space.project(name));
  const loadout = createLoadout(space, {
    local: {
      global: { tools: ["claude"], use: ["agent:alpha"] },
      projects: { first: declare(first, { local: ["agent:alpha"] }), second: declare(second, { local: ["agent:alpha"] }) },
    },
  });

  loadout.ok("sync", "second");

  assert.ok(exists(second, ALPHA));
  assert.equal(exists(first, ALPHA), false);
  assert.equal(exists(space.home, ALPHA), false);
});

/** Verifies that a project without a path on this machine is reported and skipped */
test("a project without a path is skipped", (t) => {
  const space = createSpace(t);
  const loadout = createLoadout(space, {
    config: { projects: { app: { repo: "github.com/acme/app", tools: ["claude"], local: ["agent:alpha"] } } },
  });
  assert.match(loadout.ok("sync"), /app: no path on this machine, skipped/);
});

/** Verifies that local items stay invisible to git, through the repository's own exclude file */
test("local mode leaves git status empty", (t) => {
  const { space, app, loadout } = setup(t, { local: ["agent:alpha"] });

  loadout.ok("sync");

  assert.ok(exists(app, ALPHA));
  assert.deepEqual(space.gitStatus(app), []);
  assert.match(exclude(app), /^\/\.claude\/agents\/alpha\.md$/m);
  assert.ok(exists(app, ".git", "loadout", "private.lock.json"));
  assert.equal(exists(app, ".gitignore"), false);
  assert.equal(exists(app, LOCK), false);
});

/** Verifies that a second sync of a project writes nothing */
test("a second project sync changes nothing", (t) => {
  const { space, app, loadout } = setup(t, { local: ["agent:alpha"], shared: ["agent:beta"] });
  loadout.publish();
  loadout.ok("sync");
  const before = projectState(app);
  const backups = backupsIn(space.home);

  assert.match(loadout.ok("sync"), /Nothing to change/);

  assert.deepEqual(projectState(app), before);
  assert.deepEqual(backupsIn(space.home), backups);
});

/** Verifies that a local item is refused when the project commits that file, even forced */
test("local mode is refused when git tracks the file", (t) => {
  const { app, loadout } = setup(t, { local: ["agent:alpha"] }, { [ALPHA]: "Team version\n" });
  for (const args of [["sync"], ["sync", "--force"]]) {
    const { code, out } = loadout.run(...args);
    assert.equal(code, 1);
    assert.match(out, /CONFLICT .*alpha\.md: .*git tracks this file/);
    assert.equal(read(app, ALPHA), "Team version\n");
  }
});

/** Verifies that shared items and their registry are left for the user to commit */
test("shared mode shows the files and the lock file in git status", (t) => {
  const { space, app, loadout } = setup(t, { shared: ["agent:alpha"] });
  loadout.publish();

  loadout.ok("sync");

  assert.deepEqual(space.gitStatus(app), [`?? ${ALPHA}`, `?? ${LOCK}`]);
  const lock = readLock(app);
  assert.equal(lock.commit, space.git(loadout.root, "rev-parse", "HEAD"));
  assert.deepEqual(Object.keys(lock.files), [ALPHA]);
  assert.match(lock.files[ALPHA].hash, /^[0-9a-f]{64}$/);
});

/** Verifies that a shared item or lock file that git ignores is refused */
test("shared mode is refused when git ignores the files", (t) => {
  const { app, loadout } = setup(t, { shared: ["agent:alpha"] });
  loadout.publish();
  for (const ignored of [".claude/", ".loadout/"]) {
    write(path.join(app, ".gitignore"), `${ignored}\n`);
    const { code, out } = loadout.run("sync");
    assert.equal(code, 1, ignored);
    assert.match(out, /CONFLICT .*shared item, but \.gitignore ignores it/);
    assert.equal(exists(app, ALPHA), false);
  }
});

/** Verifies that an item moved from local to shared becomes visible to git */
test("an item moves from local to shared", (t) => {
  const { space, app, loadout, reselect } = setup(t, { local: ["agent:alpha"] });
  loadout.publish();
  loadout.ok("sync");

  reselect({ shared: ["agent:alpha"] });
  loadout.ok("sync");

  assert.equal(read(app, ALPHA), itemText("agent:alpha"));
  assert.deepEqual(space.gitStatus(app), [`?? ${ALPHA}`, `?? ${LOCK}`]);
  assert.doesNotMatch(exclude(app), /alpha|loadout/);
  assert.equal(exists(app, ".git", "loadout", "private.lock.json"), false);
  assert.match(loadout.ok("sync"), /Nothing to change/);
});

/** Verifies that an item moved from shared to local before any commit disappears from git status */
test("an item moves from shared to local", (t) => {
  const { space, app, loadout, reselect } = setup(t, { shared: ["agent:alpha"] });
  loadout.publish();
  loadout.ok("sync");

  reselect({ local: ["agent:alpha"] });
  loadout.ok("sync");

  assert.equal(read(app, ALPHA), itemText("agent:alpha"));
  assert.equal(exists(app, LOCK), false);
  assert.deepEqual(space.gitStatus(app), []);
});

/** Verifies that a committed shared item cannot become local while git still tracks it */
test("a committed shared item cannot become local", (t) => {
  const { space, app, loadout, reselect } = setup(t, { shared: ["agent:alpha"] });
  loadout.publish();
  loadout.ok("sync");
  space.git(app, "add", "-A");
  space.git(app, "commit", "-q", "-m", "Add the shared agent");

  reselect({ local: ["agent:alpha"] });
  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(out, /git tracks this file/);
  assert.ok(exists(app, LOCK));
  assert.deepEqual(space.gitStatus(app), []);
});

/** Verifies that a deselected project item is deleted when intact and kept when modified */
test("a deselected project item is removed only when intact", (t) => {
  const { app, loadout, reselect } = setup(t, { local: ["agent:alpha", "agent:beta"] });
  loadout.ok("sync");
  write(path.join(app, BETA), "Edited\n");

  reselect({ local: ["agent:beta"] });
  assert.equal(loadout.run("sync").code, 1, "beta was modified");
  assert.ok(exists(app, ALPHA), "nothing is removed from a blocked project");

  fs.writeFileSync(path.join(app, BETA), itemText("agent:beta"));
  loadout.ok("sync");
  assert.equal(exists(app, ALPHA), false);
  assert.ok(exists(app, BETA));
  assert.doesNotMatch(exclude(app), /alpha/);

  write(path.join(app, BETA), "Edited\n");
  reselect({ local: [] });
  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*beta\.md: no longer selected, but modified/);
  assert.equal(read(app, BETA), "Edited\n");
});
