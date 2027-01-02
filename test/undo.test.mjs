import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, BETA, backupHolds, backupOf, backupsIn, createLoadout, createSpace, declare, exists, homeState, itemText,
  projectState, read, section, write, writeItem,
} from "./helpers.mjs";

/** A global agent, and a project that receives two local agents. */
function setup(t) {
  const space = createSpace(t);
  const app = space.project("app");
  const loadout = createLoadout(space, {
    local: {
      global: { tools: ["claude"], use: ["agent:alpha"] },
      projects: { app: declare(app, { local: ["agent:alpha", "agent:beta"] }) },
    },
  });
  return { space, app, loadout, state: () => ({ home: homeState(space.home), app: projectState(app) }) };
}

// --- remove --------------------------------------------------------------------------------------

/** Verifies that remove takes everything back and that status then shows it as to be created */
test("remove brings a project back to its initial state, then status reports it", (t) => {
  const { app, loadout, state } = setup(t);
  const before = state();
  loadout.ok("sync", "app");

  loadout.ok("remove", "app");

  assert.deepEqual(state(), before);
  assert.match(section(loadout.ok("status", "app"), "app"), /2 to create, 0 up to date/);
  assert.equal(exists(app, ALPHA), false, "status writes nothing");
});

/** Verifies that remove keeps a modified file, and that --force deletes it with a backup */
test("remove refuses a modified file unless forced", (t) => {
  const { space, app, loadout } = setup(t);
  loadout.ok("sync", "app");
  write(path.join(app, ALPHA), "Edited\n");

  assert.equal(loadout.run("remove", "app").code, 1);
  assert.equal(read(app, ALPHA), "Edited\n");
  assert.ok(exists(app, BETA), "nothing is removed from a blocked project");

  const backup = backupOf(loadout.ok("remove", "app", "--force"));
  assert.equal(exists(app, ALPHA), false);
  assert.ok(backupHolds(space.home, backup, "Edited\n"));
});

/** Verifies that remove relies on the registry alone, so a broken catalog does not prevent it */
test("remove works without a valid catalog", (t) => {
  const { space, app, loadout } = setup(t);
  loadout.ok("sync");
  fs.rmSync(path.join(loadout.root, "items"), { recursive: true });

  loadout.ok("remove", "app", "--global");

  assert.equal(exists(app, ALPHA), false);
  assert.equal(exists(space.home, ALPHA), false);
});

/** Verifies that remove never acts on everything by default */
test("remove needs a target", (t) => {
  const { app, loadout } = setup(t);
  loadout.ok("sync", "app");
  const { code, out } = loadout.run("remove");
  assert.equal(code, 1);
  assert.match(out, /Name a project, or use --global/);
  assert.ok(exists(app, ALPHA));
});

// --- restore -------------------------------------------------------------------------------------

/** Verifies that restore undoes a first sync, overwritten files and line endings included */
test("sync then restore brings back the exact previous state", (t) => {
  const { space, app, loadout, state } = setup(t);
  write(path.join(space.home, ALPHA), "Mine at home\r\n");
  write(path.join(app, ALPHA), "Mine in the project\r\n");
  const before = state();
  const backup = backupOf(loadout.ok("sync", "--force"));
  assert.notDeepEqual(state(), before);

  loadout.ok("restore", backup);

  assert.deepEqual(state(), before);
  assert.match(section(loadout.ok("status"), "app"), /CONFLICT .*alpha\.md: exists and was not deployed/);
});

/** Verifies that restoring an update gives the earlier deployment, still known as up to date */
test("restore undoes an update, registry included", (t) => {
  const { app, loadout, state } = setup(t);
  loadout.ok("sync");
  const before = state();
  writeItem(loadout.root, "agent:alpha", "Version 2");
  const backup = backupOf(loadout.ok("sync"));
  assert.equal(read(app, ALPHA), itemText("agent:alpha", "Version 2"));

  loadout.ok("restore", backup);
  assert.deepEqual(state(), before);

  writeItem(loadout.root, "agent:alpha");
  assert.match(section(loadout.ok("status"), "app"), /app: 2 up to date/);
});

/** Verifies that restore never discards later edits, unless forced and then backed up */
test("restore refuses when a file changed since, unless forced", (t) => {
  const { space, app, loadout, state } = setup(t);
  const backup = backupOf(loadout.ok("sync"));
  write(path.join(app, ALPHA), "Edited\n");
  const edited = state();

  const { code, out } = loadout.run("restore", backup);
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*alpha\.md: changed since that run/);
  assert.deepEqual(state(), edited);

  const undo = backupOf(loadout.ok("restore", backup, "--force"));
  assert.equal(exists(app, ALPHA), false);
  assert.ok(backupHolds(space.home, undo, "Edited\n"));
});

/** Verifies that restore lists the backups, previews a run, and rejects unknown names */
test("restore lists backups, supports --dry-run, and refuses unknown names", (t) => {
  const { space, loadout, state } = setup(t);
  assert.match(loadout.ok("restore"), /No backup yet/);
  const backup = backupOf(loadout.ok("sync"));
  const after = state();

  assert.ok(loadout.ok("restore").includes(backup));
  loadout.ok("restore", backup, "--dry-run");
  for (const unknown of ["20000101T000000-000Z", "../backups"]) {
    const { code, out } = loadout.run("restore", unknown);
    assert.equal(code, 1);
    assert.match(out, /No backup named/);
  }

  assert.deepEqual(state(), after);
  assert.deepEqual(backupsIn(space.home), [backup]);
});

// --- link ----------------------------------------------------------------------------------------

/** A team project that has no path yet on this machine. */
function setupLink(t) {
  const space = createSpace(t);
  const app = space.project("app");
  const loadout = createLoadout(space, {
    config: { projects: { app: { repo: "github.com/acme/app", tools: ["claude"], local: ["agent:alpha"] } } },
    local: { everywhere: [], projects: { app: { local: ["agent:beta"] } } },
  });
  return { space, app, loadout, localFile: path.join(loadout.root, "loadout.local.json") };
}

/** Verifies that link records the project's path, keeps the rest, and makes sync work */
test("link writes the path and keeps the other settings", (t) => {
  const { app, loadout, localFile } = setupLink(t);

  loadout.ok("link", "app", path.join("projects", "app"));

  const local = JSON.parse(read(localFile));
  assert.equal(path.resolve(local.projects.app.path), app);
  assert.deepEqual(local.projects.app.local, ["agent:beta"]);
  assert.deepEqual(local.everywhere, []);

  loadout.ok("sync");
  assert.ok(exists(app, ALPHA));
  assert.ok(exists(app, BETA));
});

/** Verifies that link refuses another repository, an unknown project, or missing arguments */
test("link checks the repository and the project name", (t) => {
  const { space, app, loadout, localFile } = setupLink(t);
  const before = read(localFile);
  const other = space.project("other");
  const cases = [
    [["app", other], /is not github\.com\/acme\/app/],
    [["app", path.join(space.dir, "gone")], /does not exist/],
    [["ghost", app], /Unknown project: ghost/],
    [["app"], /Usage: loadout link/],
  ];
  for (const [args, pattern] of cases) {
    const { code, out } = loadout.run("link", ...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(out, pattern);
  }
  assert.equal(read(localFile), before);
});

/** Verifies that a deleted tool folder in the home directory is created again by restore */
test("restore brings back global files after their folder was deleted", (t) => {
  const space = createSpace(t);
  const mine = path.join(space.home, ALPHA);
  write(mine, "My own agent\n");
  const loadout = createLoadout(space, { local: { global: { tools: ["claude"], use: ["agent:alpha"] } } });
  const backup = backupOf(loadout.ok("sync", "--force"));
  fs.rmSync(path.join(space.home, ".claude"), { recursive: true });

  loadout.ok("restore", backup, "--force");

  assert.equal(fs.readFileSync(mine, "utf8"), "My own agent\n");
});
