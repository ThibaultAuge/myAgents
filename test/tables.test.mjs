import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
  createLoadout, createSpace, declare, exists, filesUnder, itemText, read, realConfig, realExample, section, write, writeJson,
} from "./helpers.mjs";

/** The agents the pipeline calls, without the three that each project may leave out. */
const CORE_AGENTS = [
  "barbapapa", "butt-stallion", "curator", "dexter", "grumpy", "hancock", "hermione", "neo", "oracle", "otis",
  "samuel-morse", "turing",
];

const agentsIn = (project) => filesUnder(path.join(project, ".claude", "agents")).map((file) => file.replace(/\.md$/, ""));
const implementation = (project) => exists(project, ".claude/rules/implementation.md");

/** Verifies that the real items, configuration, and example file are valid together */
test("the real items and configuration pass check", (t) => {
  const space = createSpace(t);
  const example = realExample();
  for (const project of Object.values(example.projects)) project.path = path.join(space.dir, "example");
  const loadout = createLoadout(space, { items: "real", config: realConfig(), local: example });
  assert.match(loadout.ok("check"), /^OK: \d+ items/);
});

/** Verifies the private table: the pipeline and its core agents everywhere, timmy in nowel only */
test("private table: every project gets the pipeline, only nowel gets timmy", (t) => {
  const space = createSpace(t);
  const [nowel, vacances, domotic] = ["nowel", "vacances", "domotic"].map((name) => space.project(name));
  const loadout = createLoadout(space, {
    items: "real",
    config: { bundles: realConfig().bundles },
    local: {
      everywhere: ["bundle:pipeline"],
      projects: {
        nowel: declare(nowel, { local: ["agent:timmy"] }),
        vacances: declare(vacances),
        domotic: declare(domotic),
      },
    },
  });

  const out = loadout.ok("sync");

  assert.deepEqual(agentsIn(nowel), [...CORE_AGENTS, "timmy"].sort());
  for (const project of [vacances, domotic]) assert.deepEqual(agentsIn(project), CORE_AGENTS);
  for (const project of [nowel, vacances, domotic]) {
    assert.ok(implementation(project));
    assert.equal(exists(project, ".claude/rules/user-knowledge.md"), false, "the personal profile never goes to a project");
    assert.deepEqual(space.gitStatus(project), []);
  }

  const absent = (name) => /optional, not selected: (.*)/.exec(section(out, name))?.[1].split(", ") ?? [];
  assert.equal(absent("nowel").includes("agent:timmy"), false);
  assert.ok(absent("vacances").includes("agent:timmy"));
  assert.ok(absent("domotic").includes("agent:timmy"));
});

/** The pro table: three team projects, a shared skill, and a team agent for neebo. */
function proSetup(t, everywhere) {
  const space = createSpace(t);
  const [bbff, neebo, cdn] = ["bbff", "neebo", "cdn"].map((name) => space.project(name));
  const team = (name, local = []) => ({
    repo: `github.com/acme/${name}`,
    tools: ["claude"],
    shared: ["skill:doc-writing"],
    local,
  });
  const loadout = createLoadout(space, {
    source: "work",
    items: "real",
    config: { projects: { bbff: team("bbff"), neebo: team("neebo", ["agent:gatsby"]), cdn: team("cdn") } },
    local: { everywhere, projects: { bbff: { path: bbff }, neebo: { path: neebo }, cdn: { path: cdn } } },
  });
  write(path.join(loadout.root, "items/skills/doc-writing/SKILL.md"), itemText("skill:doc-writing"));
  const catalogFile = path.join(loadout.root, "items/catalog.json");
  const catalog = JSON.parse(read(catalogFile));
  catalog.items["skill:doc-writing"] = { targets: ["claude"] };
  writeJson(catalogFile, catalog);
  loadout.publish();
  return { space, loadout, bbff, neebo, cdn };
}

const SHARED_FILES = ["?? .claude/skills/doc-writing/SKILL.md", "?? .loadout/work.lock.json"];

/** Verifies the pro table for the person who selects the pipeline everywhere */
test("pro table: personal, team, and shared items each go where declared", (t) => {
  const { space, loadout, bbff, neebo, cdn } = proSetup(t, ["rule:implementation"]);

  loadout.ok("sync");

  for (const project of [bbff, neebo, cdn]) {
    assert.ok(implementation(project));
    assert.equal(exists(project, ".claude/agents/gatsby.md"), project === neebo);
    assert.deepEqual(space.gitStatus(project), SHARED_FILES, "git sees the shared item and nothing else");
  }
});

/** Verifies that a colleague with only project paths receives no personal item */
test("pro table: a colleague gets the team and shared items only", (t) => {
  const { loadout, bbff, neebo, cdn } = proSetup(t, undefined);

  loadout.ok("sync");

  const doc = "skills/doc-writing/SKILL.md";
  assert.deepEqual(filesUnder(path.join(neebo, ".claude")), ["agents/gatsby.md", doc]);
  for (const project of [bbff, cdn]) assert.deepEqual(filesUnder(path.join(project, ".claude")), [doc]);
});
