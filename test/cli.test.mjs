import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, BETA, createLoadout, createSpace, declare, homeState, write, writeItem, writeJson,
} from "./helpers.mjs";

/** Verifies that help succeeds while unknown commands, flags, and projects fail clearly */
test("usage errors exit with 1 and a message", (t) => {
  const loadout = createLoadout(createSpace(t));
  assert.match(loadout.ok(), /^Usage:/);
  assert.match(loadout.ok("--help"), /^Usage:/);
  const cases = [
    [["deploy"], /^Usage:/],
    [["constructor"], /^Usage:/],
    [["status", "--force"], /--force/],
    [["sync", "ghost"], /Unknown project: ghost/],
  ];
  for (const [args, pattern] of cases) {
    const { code, out } = loadout.run(...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(out, pattern);
  }
});

/** Verifies that check reports every problem at once and that sync then refuses to start */
test("check lists all the problems, and sync refuses to run with any", (t) => {
  const space = createSpace(t);
  const loadout = createLoadout(space, { local: { global: { tools: ["claude"], use: ["agent:alpha"] } } });
  assert.match(loadout.ok("check"), /^OK: 6 items, 0 bundles, 0 projects/);

  writeItem(loadout.root, "rule:stray");
  writeJson(path.join(loadout.root, "loadout.config.json"), { source: "private", typo: {} });
  const before = homeState(space.home);
  for (const command of ["check", "sync"]) {
    const { code, out } = loadout.run(command);
    assert.equal(code, 1, command);
    assert.match(out, /rule:stray: not listed/);
    assert.match(out, /unknown key "typo"/);
  }
  assert.deepEqual(homeState(space.home), before);
});

/** Verifies that check refuses a selection that cannot be resolved */
test("check refuses a selection that cannot be resolved", (t) => {
  const space = createSpace(t);
  const loadout = createLoadout(space, {
    local: { projects: { app: declare(path.join(space.dir, "app"), { local: ["template:profile", "agent:ghost"] }) } },
  });
  const { code, out } = loadout.run("check");
  assert.equal(code, 1);
  assert.match(out, /template:profile can only be installed globally/);
  assert.match(out, /unknown item agent:ghost/);
});

/** Verifies that list shows each item with its tools and the places that use it */
test("list shows where each item is used", (t) => {
  const space = createSpace(t);
  const loadout = createLoadout(space, {
    local: {
      global: { tools: ["claude"], use: ["agent:alpha"] },
      projects: { app: declare(path.join(space.dir, "app"), { local: ["rule:base"] }) },
    },
  });
  const out = loadout.ok("list");
  assert.match(out, /^agent:alpha +claude +global, app$/m);
  assert.match(out, /^rule:base +claude +app$/m);
  assert.match(out, /^agent:beta +claude +-$/m);
});

/** Verifies that status tells up to date, outdated, modified, and missing files apart */
test("status tells the four states apart and writes nothing", (t) => {
  const space = createSpace(t);
  const loadout = createLoadout(space, {
    local: { global: { tools: ["claude"], use: ["rule:base", "agent:beta", "skill:writer"] } },
  });
  loadout.ok("sync");
  writeItem(loadout.root, "agent:alpha", "Version 2");
  write(path.join(space.home, BETA), "Edited\n");
  fs.rmSync(path.join(space.home, ".claude/skills/writer/SKILL.md"));
  const before = homeState(space.home);

  const out = loadout.ok("status", "--global");

  assert.match(out, /^global: .*1 up to date$/m);
  assert.ok(out.includes(`updated  ${ALPHA}`), out);
  assert.match(out, /CONFLICT .*beta\.md: modified since/);
  assert.match(out, /missing +\.claude\/skills\/writer\/SKILL\.md/);
  assert.deepEqual(homeState(space.home), before);
});
