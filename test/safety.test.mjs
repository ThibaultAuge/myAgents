import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { hash } from "../lib/util.mjs";
import {
  ALPHA, createLoadout, createSpace, declare, exists, filesUnder, read, write, writeJson,
} from "./helpers.mjs";

function setup(t, selection = { local: ["agent:alpha"] }) {
  const space = createSpace(t);
  const app = space.project("app");
  const loadout = createLoadout(space, { local: { projects: { app: declare(app, selection) } } });
  return { space, app, loadout };
}

/** Requires that a run fails on a conflict, forced or not. */
function assertRefused(loadout, pattern) {
  for (const args of [["sync"], ["sync", "--force"]]) {
    const { code, out } = loadout.run(...args);
    assert.equal(code, 1, `${args.join(" ")} must fail:\n${out}`);
    assert.match(out, pattern);
  }
}

/** Verifies that a link inside a project cannot send files outside of it */
test("a junction leading outside the project is refused", (t) => {
  const { space, app, loadout } = setup(t);
  const outside = path.join(space.dir, "outside");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(app, ".claude"), "junction");

  assertRefused(loadout, /CONFLICT .*alpha\.md.*leads outside/);

  assert.deepEqual(filesUnder(outside), []);
});

/** Verifies that a link inside the global folder cannot send files outside of it */
test("a junction leading outside the global folder is refused", (t) => {
  const space = createSpace(t);
  const loadout = createLoadout(space, { local: { global: { tools: ["claude"], use: ["agent:alpha"] } } });
  const outside = path.join(space.dir, "outside");
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(space.home, ".claude"));
  fs.symlinkSync(outside, path.join(space.home, ".claude", "agents"), "junction");

  assertRefused(loadout, /CONFLICT .*alpha\.md.*leads outside/);

  assert.deepEqual(filesUnder(outside), []);
});

/** Verifies that a committed registry cannot make loadout delete files out of its folders */
test("a tampered shared lock file is refused", (t) => {
  const { space, app, loadout } = setup(t);
  const content = "Precious\n";
  const inside = [".git/hooks/pre-commit", "src/main.js", ".claude/settings.json"];
  const victims = ["../../victim.txt", ".claude/../../../victim.txt", ...inside];
  write(path.join(space.dir, "victim.txt"), content);
  for (const rel of inside) write(path.join(app, rel), content);

  for (const rel of victims) {
    writeJson(path.join(app, ".loadout/private.lock.json"), {
      version: 1,
      source: "private",
      files: { [rel]: { item: "agent:alpha", tool: "claude", hash: hash(Buffer.from(content)) } },
    });
    for (const command of ["sync", "remove"]) {
      const { code, out } = loadout.run(command, "app", "--force");
      assert.equal(code, 1, `${command} ${rel}`);
      assert.match(out, /CONFLICT .*invalid entry/);
    }
    assert.equal(read(app, rel), content, rel);
  }
  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that a folder holding another repository than the declared one is refused */
test("a wrong repository is refused", (t) => {
  const { space, app, loadout } = setup(t);
  space.git(app, "config", "remote.origin.url", "https://github.com/acme/other.git");

  assertRefused(loadout, /CONFLICT .*is not github\.com\/acme\/app/);

  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that the declared repository matches whatever the form of its remote address */
test("an SSH remote matches the declared repository", (t) => {
  const { space, app, loadout } = setup(t);
  space.git(app, "config", "remote.origin.url", "git@github.com:Acme/App.git");
  loadout.ok("sync");
  assert.ok(exists(app, ALPHA));
});

/** Verifies that a path that is missing or is not a repository root is refused */
test("a path that is not the root of a repository is refused", (t) => {
  const { space, app, loadout } = setup(t);
  const inner = path.join(app, "packages");
  fs.mkdirSync(inner);
  for (const [dir, reason] of [[inner, /not the root of a git repository/], [path.join(space.dir, "gone"), /does not exist/]]) {
    loadout.setLocal({ projects: { app: { ...declare(app, { local: ["agent:alpha"] }), path: dir } } });
    assertRefused(loadout, reason);
  }
  assert.deepEqual(filesUnder(inner), []);
});

/** Verifies that a damaged exclude block blocks the project and is left for the user to fix */
test("a damaged exclude block is refused", (t) => {
  const { app, loadout } = setup(t);
  const file = path.join(app, ".git", "info", "exclude");
  const damaged = "# >>> loadout:private\n/.claude/agents/alpha.md\n*.log\n";
  write(file, damaged);

  assertRefused(loadout, /CONFLICT .*block is damaged/);

  assert.equal(read(file), damaged);
  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that the lines a user wrote in the exclude file survive a sync and a remove */
test("the user's own exclude lines are kept", (t) => {
  const { app, loadout } = setup(t);
  const file = path.join(app, ".git", "info", "exclude");
  write(file, "*.log\n");

  loadout.ok("sync");
  assert.match(read(file), /^\*\.log\n/);

  loadout.ok("remove", "app");
  assert.equal(read(file), "*.log\n");
  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that git could not see local files under another name, through a link in the project */
test("a junction staying inside the project is refused for a local item", (t) => {
  const { app, loadout } = setup(t);
  const real = path.join(app, "config", "claude");
  fs.mkdirSync(real, { recursive: true });
  fs.symlinkSync(real, path.join(app, ".claude"), "junction");

  assertRefused(loadout, /CONFLICT .*alpha\.md: reached through a link/);

  assert.deepEqual(filesUnder(real), []);
});
