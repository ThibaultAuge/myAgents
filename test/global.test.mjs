import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, BETA, backupHolds, backupOf, backupsIn, createLoadout, createSpace, exists, homeState, itemText, read, write,
  writeItem,
} from "./helpers.mjs";

const useGlobally = (...use) => ({ global: { tools: ["claude"], use } });

function setup(t, ...use) {
  const space = createSpace(t);
  return { home: space.home, loadout: createLoadout(space, { local: useGlobally(...use) }) };
}

/** Verifies that files already identical, CRLF included, are adopted without being rewritten */
test("first sync adopts identical files without rewriting them", (t) => {
  const { home, loadout } = setup(t, "agent:alpha", "agent:beta");
  const crlf = itemText("agent:alpha").replaceAll("\n", "\r\n");
  write(path.join(home, ALPHA), crlf);
  write(path.join(home, BETA), itemText("agent:beta"));
  const past = new Date("2020-01-01T00:00:00Z");
  for (const rel of [ALPHA, BETA]) fs.utimesSync(path.join(home, rel), past, past);

  assert.match(loadout.ok("sync", "--global"), /2 to adopt/);

  assert.equal(read(home, ALPHA), crlf);
  for (const rel of [ALPHA, BETA]) assert.equal(fs.statSync(path.join(home, rel)).mtimeMs, past.getTime(), rel);
  assert.ok(exists(home, ".loadout/private.lock.json"));
});

/** Verifies that a second sync writes nothing and keeps no backup */
test("second sync changes nothing and creates no backup", (t) => {
  const { home, loadout } = setup(t, "rule:base", "skill:writer", "template:profile");
  loadout.ok("sync");
  const before = homeState(home);
  const backups = backupsIn(home);

  assert.match(loadout.ok("sync"), /Nothing to change/);

  assert.deepEqual(homeState(home), before);
  assert.deepEqual(backupsIn(home), backups);
});

/** Verifies that an intact deployed file follows a change of its source */
test("sync updates an intact file after the source changed", (t) => {
  const { home, loadout } = setup(t, "agent:alpha");
  loadout.ok("sync");
  writeItem(loadout.root, "agent:alpha", "Version 2");

  const backup = backupOf(loadout.ok("sync"));

  assert.equal(read(home, ALPHA), itemText("agent:alpha", "Version 2"));
  assert.ok(backupHolds(home, backup, itemText("agent:alpha")), "the old version is saved");
});

/** Verifies that a template is created once, then belongs to the user */
test("a template is never overwritten nor removed", (t) => {
  const { home, loadout } = setup(t, "template:profile", "agent:alpha");
  loadout.ok("sync");
  const file = path.join(home, ".claude/profile.md");
  assert.equal(read(file), itemText("template:profile"));
  fs.writeFileSync(file, "My own notes\n");
  writeItem(loadout.root, "template:profile", "Version 2");

  loadout.ok("sync", "--force");
  assert.equal(read(file), "My own notes\n", "after a sync, even forced");

  loadout.setLocal(useGlobally("agent:alpha"));
  loadout.ok("sync");
  assert.equal(read(file), "My own notes\n", "after it is deselected");

  loadout.ok("remove", "--global");
  assert.equal(read(file), "My own notes\n", "after remove");
  assert.equal(exists(home, ALPHA), false);
});

/** Verifies that an unknown different file blocks the whole target until it is forced */
test("an unknown different file is a conflict, and --force overwrites it with a backup", (t) => {
  const { home, loadout } = setup(t, "agent:alpha", "agent:beta");
  write(path.join(home, ALPHA), "Mine\n");

  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*alpha\.md: exists and was not deployed/);
  assert.equal(read(home, ALPHA), "Mine\n");
  assert.equal(exists(home, BETA), false, "nothing is written on a blocked target");

  const backup = backupOf(loadout.ok("sync", "--force"));
  assert.equal(read(home, ALPHA), itemText("agent:alpha"));
  assert.ok(backupHolds(home, backup, "Mine\n"));
});

/** Verifies that a file edited after its deployment is never silently overwritten */
test("a file modified after deployment is a conflict, and --force overwrites it with a backup", (t) => {
  const { home, loadout } = setup(t, "agent:alpha");
  loadout.ok("sync");
  write(path.join(home, ALPHA), "Edited\n");

  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*alpha\.md: modified since/);
  assert.equal(read(home, ALPHA), "Edited\n");

  const backup = backupOf(loadout.ok("sync", "--force"));
  assert.equal(read(home, ALPHA), itemText("agent:alpha"));
  assert.ok(backupHolds(home, backup, "Edited\n"));
});

/** Verifies that a deselected item is deleted when intact, with a backup */
test("a deselected item is removed when its file is intact", (t) => {
  const { home, loadout } = setup(t, "agent:alpha", "agent:beta");
  loadout.ok("sync");
  loadout.setLocal(useGlobally("agent:beta"));

  const backup = backupOf(loadout.ok("sync"));

  assert.equal(exists(home, ALPHA), false);
  assert.ok(exists(home, BETA));
  assert.ok(backupHolds(home, backup, itemText("agent:alpha")));
});

/** Verifies that a deselected item edited on the machine is kept and reported */
test("a deselected item is a conflict when its file was modified", (t) => {
  const { home, loadout } = setup(t, "agent:alpha", "agent:beta");
  loadout.ok("sync");
  write(path.join(home, ALPHA), "Edited\n");
  loadout.setLocal(useGlobally("agent:beta"));

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*alpha\.md: no longer selected, but modified/);
  assert.equal(read(home, ALPHA), "Edited\n");
});

/** Verifies that files loadout never deployed are left alone */
test("files unknown to loadout are never touched", (t) => {
  const { home, loadout } = setup(t, "agent:alpha");
  write(path.join(home, ".claude/agents/mine.md"), "Mine\n");
  write(path.join(home, ".claude/settings.json"), "{}\n");

  loadout.ok("sync");
  loadout.ok("remove", "--global");

  assert.equal(read(home, ".claude/agents/mine.md"), "Mine\n");
  assert.equal(read(home, ".claude/settings.json"), "{}\n");
});
