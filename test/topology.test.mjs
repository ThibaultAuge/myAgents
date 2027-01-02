import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  ALPHA, createLoadout, createSpace, declare, exists, filesUnder, homeState, itemText, read, section,
} from "./helpers.mjs";

const LOCAL = { local: ["agent:alpha"] };

/** Verifies that two projects in one repository are both refused without stopping the others */
test("two projects that are worktrees of one repository are refused", (t) => {
  const space = createSpace(t);
  const app = space.project("app", { "README.md": "App\n" });
  const feature = path.join(space.dir, "feature");
  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");
  const other = space.project("other");
  const loadout = createLoadout(space, {
    local: {
      projects: {
        one: declare(app, LOCAL),
        two: declare(feature, { ...LOCAL, repo: "github.com/acme/app" }),
        other: declare(other, LOCAL),
      },
    },
  });

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.match(section(out, "one"), /CONFLICT two is in the same repository/);
  assert.match(section(out, "two"), /CONFLICT one is in the same repository/);
  assert.equal(exists(app, ALPHA), false);
  assert.equal(exists(feature, ALPHA), false);
  assert.ok(exists(other, ALPHA));
});

/** A home folder that is a repository, declared as a project with an item also used globally. */
function homeAsProject(t) {
  const space = createSpace(t);
  space.git(space.home, "init", "-q");
  const loadout = createLoadout(space, {
    local: {
      global: { tools: ["claude"], use: ["agent:alpha"] },
      projects: { dotfiles: declare(space.home, { ...LOCAL, repo: undefined }) },
    },
  });
  return { home: space.home, loadout };
}

/** Verifies that one file wanted by two targets goes to the first and blocks the second */
test("a home folder declared as a project cannot deploy a global item again", (t) => {
  const { home, loadout } = homeAsProject(t);

  const { code, out } = loadout.run("sync");

  assert.equal(code, 1);
  assert.doesNotMatch(section(out, "global"), /CONFLICT/);
  assert.match(section(out, "dotfiles"), /CONFLICT the home folder cannot be a project/);
  assert.equal(read(home, ALPHA), itemText("agent:alpha"));
  assert.equal(exists(home, ".git", "loadout"), false);
});

/** Verifies that the refusal still holds when the global files are already up to date */
test("a home folder declared as a project stays refused on the next sync", (t) => {
  const { home, loadout } = homeAsProject(t);
  loadout.publish();
  loadout.run("sync");
  const before = homeState(home);

  const { code } = loadout.run("sync");

  assert.deepEqual(homeState(home), before, "the global files and registry are not taken over");
  assert.equal(code, 1);
});

/** Verifies that removing such a project does not delete what belongs to the global target */
test("removing a home folder project keeps the global files", (t) => {
  const { home, loadout } = homeAsProject(t);
  loadout.ok("sync", "--global");
  const before = homeState(home);

  loadout.run("remove", "dotfiles");

  assert.deepEqual(homeState(home), before);
});

/** Verifies that a linked .git/info is seen while planning, so that other targets still deploy */
test("a linked .git/info is a conflict for its project only", (t) => {
  const space = createSpace(t);
  const [app, other] = ["app", "other"].map((name) => space.project(name));
  const outside = path.join(space.dir, "outside");
  fs.mkdirSync(outside);
  fs.rmSync(path.join(app, ".git", "info"), { recursive: true, force: true });
  fs.symlinkSync(outside, path.join(app, ".git", "info"), "junction");
  const loadout = createLoadout(space, {
    local: { projects: { app: declare(app, LOCAL), other: declare(other, LOCAL) } },
  });

  for (const args of [["sync", "--dry-run"], ["sync"]]) {
    const { code, out } = loadout.run(...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(section(out, "app"), /CONFLICT .*exclude leads outside/);
    assert.doesNotMatch(section(out, "other"), /CONFLICT/);
  }

  assert.deepEqual(filesUnder(outside), []);
  assert.equal(exists(app, ALPHA), false);
  assert.ok(exists(other, ALPHA));
});

/** A folder on a drive that is not there, or a plain missing folder outside Windows. */
function unreachablePath() {
  if (process.platform !== "win32") return "/loadout-test-missing/app";
  const letter = [..."ZYXWVUTSRQPONMLKJIHGFED"].find((candidate) => !fs.existsSync(`${candidate}:\\`));
  return `${letter ?? "B"}:\\loadout-test-missing\\app`;
}

/** Verifies that unreachable project paths block their own project and nothing else */
test("an unreachable project path only affects its own project", (t) => {
  const space = createSpace(t);
  const [app, good] = ["app", "good"].map((name) => space.project(name));
  const target = path.join(space.dir, "deleted");
  const dangling = path.join(space.dir, "dangling");
  fs.mkdirSync(target);
  fs.symlinkSync(target, dangling, "junction");
  fs.rmdirSync(target);
  const loadout = createLoadout(space, {
    local: {
      projects: {
        absent: declare(unreachablePath(), { ...LOCAL, repo: "github.com/acme/app" }),
        broken: declare(dangling, LOCAL),
        good: declare(good, LOCAL),
      },
    },
  });

  assert.match(loadout.ok("check"), /^OK: /);
  assert.match(loadout.ok("list"), /^agent:alpha .*absent, broken, good$/m);

  const { code, out } = loadout.run("sync");
  assert.equal(code, 1);
  for (const name of ["absent", "broken"]) assert.match(section(out, name), /CONFLICT .*does not exist/);
  assert.doesNotMatch(section(out, "good"), /CONFLICT/);
  assert.ok(exists(good, ALPHA));

  loadout.ok("link", "absent", app);
  loadout.ok("sync", "absent");
  assert.ok(exists(app, ALPHA));
});

/** Verifies that removing a project taken out of the configuration says how to proceed */
test("remove of an undeclared project explains to declare it again", (t) => {
  const { code, out } = createLoadout(createSpace(t)).run("remove", "ghost");
  assert.equal(code, 1);
  assert.match(out, /Unknown project: ghost.*declare it again/);
});
