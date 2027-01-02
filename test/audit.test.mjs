import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { printableRemote } from "../lib/git.mjs";
import { hash } from "../lib/util.mjs";
import {
  ALPHA, createLoadout, createSpace, declare, exists, itemText, projectState, read, write, writeJson,
} from "./helpers.mjs";

/** One project that receives a local agent. `files` are committed in it. */
function setup(t, files, selection = { local: ["agent:alpha"] }) {
  const space = createSpace(t);
  const app = space.project("app", files);
  const loadout = createLoadout(space, { local: { projects: { app: declare(app, selection) } } });
  return { space, app, loadout };
}

const lockWith = (app, files) => writeJson(path.join(app, ".loadout", "private.lock.json"), { version: 1, source: "private", files });
const entry = (content) => ({ item: "agent:alpha", tool: "claude", hash: hash(Buffer.from(content)) });

/** Verifies that a git.exe placed in a project never runs, without the variable that hides the problem */
test("a git.exe in the current folder is not used", { skip: process.platform !== "win32" }, (t) => {
  const { space, app, loadout } = setup(t);
  fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "hostname.exe"), path.join(app, "git.exe"));
  const env = Object.fromEntries(
    Object.entries(space.env).filter(([name]) => name.toLowerCase() !== "nodefaultcurrentdirectoryinexepath"),
  );

  const script = path.join(loadout.root, "bin", "loadout.mjs");
  const result = spawnSync(process.execPath, [script, "sync"], { cwd: app, env, encoding: "utf8", windowsHide: true });

  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(read(app, ALPHA), itemText("agent:alpha"));
});

/** Verifies that the hook gives new worktrees what was deployed, not what the checkout holds now */
test("the hook copies the deployed version, not the current one", (t) => {
  const { space, app, loadout } = setup(t, { ".worktreeinclude": ".env\n" });
  loadout.ok("sync");
  write(path.join(app, ALPHA), "Version of another branch\n");
  const feature = path.join(space.dir, "feature");

  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");

  assert.equal(read(feature, ALPHA), itemText("agent:alpha"));
});

/** Verifies that the hook does not write through a link that a branch could hold */
test("the hook does not follow links", (t) => {
  const { space, app, loadout } = setup(t, { ".worktreeinclude": ".env\n" });
  loadout.ok("sync");
  const feature = path.join(space.dir, "feature");
  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");
  const outside = path.join(space.dir, "outside");
  fs.mkdirSync(outside);
  fs.rmSync(path.join(feature, ".claude"), { recursive: true });
  const runHook = () => space.git(feature, "hook", "run", "post-checkout", "--", "0".repeat(40), "0".repeat(40), "1");

  fs.symlinkSync(outside, path.join(feature, ".claude"), "junction");
  runHook();
  assert.deepEqual(fs.readdirSync(outside), []);

  fs.unlinkSync(path.join(feature, ".claude"));
  runHook();
  assert.ok(exists(feature, ALPHA), "without the link, the same run copies the file");
});

/** Verifies that a committed registry cannot get a personal file deleted, even forced */
test("a file claimed only by the project's registry is never force-deleted", (t) => {
  const { app, loadout } = setup(t, undefined, {});
  loadout.publish();
  const mine = ".claude/skills/my-notes/SKILL.md";
  write(path.join(app, mine), "Personal\n");
  lockWith(app, { [mine]: entry("Something else") });
  const before = projectState(app);

  const { code, out } = loadout.run("sync", "--force");

  assert.equal(code, 1);
  assert.match(out, /CONFLICT .*my-notes\/SKILL\.md: listed by the project's registry/);
  assert.deepEqual(projectState(app), before);
});

/** Verifies that another spelling of a deployed path does not delete the deployed file */
test("a registry entry differing only by case is ignored", (t) => {
  const { app, loadout } = setup(t);
  loadout.ok("sync");
  lockWith(app, { ".claude/agents/ALPHA.md": entry(itemText("agent:alpha")) });

  loadout.run("sync");

  assert.equal(read(app, ALPHA), itemText("agent:alpha"));

  loadout.ok("remove", "app");
  assert.equal(exists(app, ALPHA), false);
});

/** Verifies that the hook respects a .gitignore that only the new branch has */
test("the hook does not copy files that the branch makes visible to git", (t) => {
  const { space, app, loadout } = setup(t, { ".worktreeinclude": ".env\n" });
  space.git(app, "switch", "-q", "-c", "revealing");
  write(path.join(app, ".gitignore"), "!/.claude/**\n");
  space.git(app, "add", "-A");
  space.git(app, "commit", "-q", "-m", "Reveal");
  space.git(app, "switch", "-q", "-");
  loadout.ok("sync");
  const review = path.join(space.dir, "review");

  space.git(app, "worktree", "add", "-q", review, "revealing");

  assert.equal(exists(review, ALPHA), false);
  assert.deepEqual(space.gitStatus(review), []);
});

/** Verifies that renaming a skill file only by case neither loses it nor leaves the old one behind */
test("a skill file renamed by case stays deployed once", (t) => {
  const { space, app, loadout } = setup(t, { ".worktreeinclude": ".env\n" }, { local: ["skill:writer"] });
  const source = path.join(loadout.root, "items", "skills", "writer");
  const deployed = path.join(app, ".claude", "skills", "writer");
  write(path.join(source, "Guide.md"), "Guide\n");
  loadout.ok("sync");
  fs.renameSync(path.join(source, "Guide.md"), path.join(source, "guide.md"));
  loadout.ok("sync");

  const guides = (dir) => fs.readdirSync(dir).filter((name) => /^guide\.md$/i.test(name));
  assert.equal(guides(deployed).length, 1);
  assert.equal(read(deployed, "guide.md"), "Guide\n");
  assert.deepEqual(space.gitStatus(app), []);
  const feature = path.join(space.dir, "feature");
  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");
  assert.equal(guides(path.join(feature, ".claude", "skills", "writer")).length, 1);
});

/** Verifies that a skill file renamed by case and changed at once is an update, not a conflict */
test("a skill file renamed by case and changed is updated", (t) => {
  const { app, loadout } = setup(t, undefined, { local: ["skill:writer"] });
  const source = path.join(loadout.root, "items", "skills", "writer");
  const deployed = path.join(app, ".claude", "skills", "writer");
  write(path.join(source, "Guide.md"), "Guide\n");
  loadout.ok("sync");
  fs.renameSync(path.join(source, "Guide.md"), path.join(source, "guide.md"));
  write(path.join(source, "guide.md"), "Guide, version 2\n");

  loadout.ok("sync");

  assert.equal(fs.readdirSync(deployed).filter((name) => /^guide\.md$/i.test(name)).length, 1);
  assert.equal(read(deployed, "guide.md"), "Guide, version 2\n");
  assert.match(loadout.ok("sync"), /Nothing to change/);
});

/** Verifies that text coming from a project cannot drive the terminal */
test("control characters are not printed", (t) => {
  const { app, loadout } = setup(t);
  lockWith(app, { "\u001b[2Jhidden\nAll is well": entry("x") });

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(out, /invalid entry/);
  assert.ok(!out.includes("\u001b"));
  assert.doesNotMatch(out, /^All is well/m);
});

/** Verifies that credentials are neither accepted in the configuration nor printed */
test("credentials in remotes are refused and hidden", (t) => {
  assert.equal(printableRemote("https://u:p@ss@host/o/n.git"), "host/o/n");
  assert.equal(printableRemote("https://u:pa/ss@host/o/n.git"), "(hidden)");

  const { app, loadout } = setup(t);
  for (const repo of ["https://user:secret@github.com/acme/app", "https://token@github.com/acme/app"]) {
    loadout.setLocal({ projects: { app: { ...declare(app, { local: [] }), repo } } });
    const { code, out } = loadout.run("check");
    assert.equal(code, 1);
    assert.match(out, /must not hold credentials/);
    assert.doesNotMatch(out, /secret|token@/);
  }
  loadout.setLocal({ projects: { app: { ...declare(app, { local: [] }), repo: "git@github.com:acme/app.git" } } });
  loadout.ok("check");
});

/** Verifies that a link in an item cannot bring a private file into a project */
test("links inside a skill are refused", (t) => {
  const { space, loadout } = setup(t);
  const secret = path.join(space.dir, "private");
  write(path.join(secret, "key.md"), "Private\n");
  fs.symlinkSync(secret, path.join(loadout.root, "items", "skills", "writer", "notes"), "junction");

  const { code, out } = loadout.run("check");

  assert.equal(code, 1);
  assert.match(out, /notes: links are not allowed in items/);
});

/** Verifies that a cloned registry and link cannot make loadout delete another file of the project */
test("a registered file reached through a link is not deleted", (t) => {
  const { app, loadout } = setup(t, { "src/SKILL.md": "Mine\n" });
  loadout.publish();
  fs.mkdirSync(path.join(app, ".opencode", "skills"), { recursive: true });
  fs.symlinkSync(path.join(app, "src"), path.join(app, ".opencode", "skills", "x"), "junction");
  lockWith(app, { ".opencode/skills/x/SKILL.md": { item: "skill:x", tool: "opencode", hash: hash(Buffer.from("Mine\n")) } });

  for (const args of [["sync"], ["sync", "--force"], ["remove", "app"]]) {
    const { code, out } = loadout.run(...args);
    assert.notEqual(code, 0, out);
    assert.match(out, /x\/SKILL\.md: reached through a link, loadout deletes only its own files/);
    assert.equal(read(app, "src/SKILL.md"), "Mine\n");
  }
});
