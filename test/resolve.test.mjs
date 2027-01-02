import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveGlobal, resolveProject } from "../lib/resolve.mjs";

/** A catalog built in memory. Items target Claude and need nothing unless they say otherwise. */
const catalogOf = (items) =>
  new Map(
    Object.entries(items).map(([id, { text = "Text\n", ...entry }]) => {
      const [type, name] = id.split(":");
      const files = [{ name: type === "skill" ? "SKILL.md" : `${name}.md`, content: Buffer.from(text) }];
      return [id, { id, type, name, files, targets: ["claude"], requires: [], optional: [], ...entry }];
    }),
  );

const configOf = ({ bundles = {}, ...rest } = {}) => ({
  source: "private",
  bundles: new Map(Object.entries(bundles)),
  projects: new Map(),
  global: null,
  everywhere: [],
  ...rest,
});

const projectOf = (selection) => ({ name: "app", tools: ["claude"], shared: [], local: [], ...selection });
const resolve = (items, selection, config) => resolveProject(catalogOf(items), configOf(config), projectOf(selection));
const useGlobally = (...use) => ({ tools: ["claude"], use });

describe("project resolution", () => {
  /** Verifies that requirements are followed through several levels and reported */
  test("includes transitive requirements", () => {
    const items = {
      "rule:a": { requires: ["context:b"] },
      "context:b": { requires: ["agent:c"] },
      "agent:c": {},
      "agent:d": {},
    };
    const result = resolve(items, { local: ["rule:a"] });
    assert.deepEqual(result.errors, []);
    assert.deepEqual([...result.local.keys()].sort(), [".claude/agents/c.md", ".claude/context/b.md", ".claude/rules/a.md"]);
    assert.deepEqual([...result.required].sort(), ["agent:c", "context:b"]);
  });

  /** Verifies that items requiring each other resolve without looping */
  test("accepts circular requirements", () => {
    const items = { "rule:a": { requires: ["rule:b"] }, "rule:b": { requires: ["rule:a"] } };
    assert.deepEqual([...resolve(items, { local: ["rule:a"] }).ids].sort(), ["rule:a", "rule:b"]);
  });

  /** Verifies that a bundle brings its items and that an unknown one is an error */
  test("expands bundles", () => {
    const config = { bundles: { kit: ["agent:a", "agent:b"] } };
    const items = { "agent:a": {}, "agent:b": {} };
    assert.deepEqual([...resolve(items, { local: ["bundle:kit"] }, config).ids], ["agent:a", "agent:b"]);
    assert.match(resolve(items, { local: ["bundle:kut"] }, config).errors.join(), /unknown bundle:kut/);
  });

  /** Verifies that an unknown item is an error wherever it is selected */
  test("refuses an unknown item", () => {
    const items = { "agent:a": {} };
    for (const selection of [{ shared: ["agent:ghost"] }, { local: ["agent:ghost"] }]) {
      assert.match(resolve(items, selection).errors.join(), /project app: unknown item agent:ghost/);
    }
    assert.match(resolve(items, {}, { everywhere: ["agent:ghost"] }).errors.join(), /unknown item agent:ghost/);
  });

  /** Verifies that a global-only item is refused in a project, selected or required */
  test("refuses a global-only item in a project", () => {
    const items = { "rule:me": { scope: "global" }, "rule:a": { requires: ["rule:me"] } };
    assert.match(resolve(items, { local: ["rule:me"] }).errors.join(), /rule:me can only be installed globally/);
    assert.match(resolve(items, { local: ["rule:a"] }).errors.join(), /rule:me \(required by rule:a\) can only/);
  });

  /** Verifies that an optional item is left out and reported, without an error */
  test("reports an absent optional item", () => {
    const items = { "rule:a": { optional: ["agent:b"] }, "agent:b": {} };
    const without = resolve(items, { local: ["rule:a"] });
    assert.deepEqual(without.errors, []);
    assert.deepEqual(without.absent, ["agent:b"]);
    assert.equal(without.ids.has("agent:b"), false);
    assert.deepEqual(resolve(items, { local: ["rule:a", "agent:b"] }).absent, []);
  });

  /** Verifies that a team pipeline works without the personal profile, reported as absent */
  test("resolves a pipeline without the knowledge profile", () => {
    const items = { "rule:pipeline": { optional: ["rule:me"] }, "rule:me": { scope: "global" } };
    const team = resolve(items, { local: ["rule:pipeline"] });
    assert.deepEqual(team.errors, []);
    assert.deepEqual(team.absent, ["rule:me"]);
    const mine = resolve(items, { local: ["rule:pipeline"] }, { global: useGlobally("rule:me") });
    assert.deepEqual(mine.absent, []);
    assert.equal(mine.ids.has("rule:me"), false);
  });

  /** Verifies that an item for another tool is an error when the project names it */
  test("refuses an explicit item that does not support the tool", () => {
    const items = { "agent:other": { targets: ["opencode"] }, "rule:a": { requires: ["agent:other"] } };
    assert.match(resolve(items, { local: ["agent:other"] }).errors.join(), /agent:other does not support claude/);
    assert.match(resolve(items, { shared: ["agent:other"] }).errors.join(), /agent:other does not support claude/);
    assert.match(resolve(items, { local: ["rule:a"] }).errors.join(), /required by rule:a\) does not support claude/);
  });

  /** Verifies that an item for another tool is skipped with a note in "everywhere" */
  test("skips an item of everywhere that does not support the tool", () => {
    const items = { "agent:other": { targets: ["opencode"] }, "agent:a": {} };
    const result = resolve(items, {}, { everywhere: ["agent:other", "agent:a"] });
    assert.deepEqual(result.errors, []);
    assert.deepEqual([...result.ids], ["agent:a"]);
    assert.match(result.infos.join(), /skipped, no support for claude: agent:other/);
  });

  /** Verifies that a requirement for another tool is an error even through "everywhere" */
  test("refuses an unsupported requirement in everywhere", () => {
    const items = { "agent:other": { targets: ["opencode"] }, "rule:a": { requires: ["agent:other"] } };
    assert.match(resolve(items, {}, { everywhere: ["rule:a"] }).errors.join(), /does not support claude/);
  });

  /** Verifies that an item selected as shared and local is deployed as shared only */
  test("prefers shared over local", () => {
    const result = resolve({ "agent:a": {}, "agent:b": {} }, { shared: ["agent:a"], local: ["agent:a", "agent:b"] });
    assert.deepEqual([...result.shared.keys()], [".claude/agents/a.md"]);
    assert.deepEqual([...result.local.keys()], [".claude/agents/b.md"]);
  });

  /** Verifies that the root placeholder becomes the project's own folder */
  test("renders the root placeholder for a project", () => {
    const result = resolve({ "rule:a": { text: "{{root}}/x {{root}}/y" } }, { local: ["rule:a"] });
    assert.equal(result.local.get(".claude/rules/a.md").content.toString(), ".claude/x .claude/y");
  });
});

describe("projects with several tools", () => {
  const ALL = ["claude", "opencode", "vibe"];

  /** Verifies that each tool gets what it supports, with one note per tool for the rest */
  test("skips what only another tool of the project supports", () => {
    const items = { "rule:a": {}, "rule:b": {}, "agent:c": { targets: ALL } };
    const { errors, infos, local } = resolve(items, { tools: ALL, local: Object.keys(items) });
    assert.deepEqual(errors, []);
    assert.deepEqual(infos, [
      "skipped, no support for opencode: rule:a, rule:b",
      "skipped, no support for vibe: rule:a, rule:b",
    ]);
    assert.deepEqual([...local.keys()].sort(), [
      ".claude/agents/c.md", ".claude/rules/a.md", ".claude/rules/b.md", ".opencode/agents/c.md", ".vibe/agents/c.toml",
    ]);
  });

  /** Verifies that a requirement missing for one tool is an error, even if selected by name */
  test("refuses a requirement that one tool does not support", () => {
    const items = { "rule:a": {}, "agent:c": { targets: ["claude", "opencode"], requires: ["rule:a"] } };
    for (const local of [["agent:c"], ["rule:a", "agent:c"]]) {
      const { errors } = resolve(items, { tools: ["claude", "opencode"], local });
      assert.deepEqual(errors, ["project app: rule:a (required by agent:c) does not support opencode"]);
    }
  });

  /** Verifies that a bundle gives a tool the items it supports, and is refused when there are none */
  test("installs the part of a bundle that the tool supports", () => {
    const items = { "agent:c": { targets: ["claude", "vibe"] }, "agent:d": {}, "rule:a": {} };
    const config = { bundles: { mixed: ["agent:c", "agent:d"], rules: ["rule:a"] } };
    const mixed = resolve(items, { tools: ["vibe"], local: ["bundle:mixed"] }, config);
    assert.deepEqual(mixed.errors, []);
    assert.deepEqual(mixed.infos, ["skipped, no support for vibe: agent:d"]);
    assert.deepEqual([...mixed.local.keys()], [".vibe/agents/c.toml"]);
    const { errors } = resolve(items, { tools: ["vibe"], local: ["bundle:rules"] }, config);
    assert.deepEqual(errors, ["project app: rule:a does not support vibe"]);
  });

  /** Verifies that an item that no tool of the project supports is an error */
  test("refuses an item that no tool of the project supports", () => {
    const { errors } = resolve({ "agent:c": { targets: ["vibe"] } }, { tools: ["claude", "opencode"], local: ["agent:c"] });
    assert.deepEqual(errors, [
      "project app: agent:c does not support claude",
      "project app: agent:c does not support opencode",
    ]);
  });
});

describe("global resolution", () => {
  const resolveFor = (items, ...use) => resolveGlobal(catalogOf(items), configOf({ global: useGlobally(...use) }));

  /** Verifies that global items land in the home folder's tree with the home root */
  test("renders every item type at its destination", () => {
    const items = {
      "instructions:global": { scope: "global", text: "{{root}}/rules" },
      "template:profile": { scope: "global" },
      "skill:writer": {},
    };
    const { errors, files } = resolveFor(items, ...Object.keys(items));
    assert.deepEqual(errors, []);
    assert.deepEqual([...files.keys()].sort(), [".claude/CLAUDE.md", ".claude/profile.md", ".claude/skills/writer/SKILL.md"]);
    assert.equal(files.get(".claude/CLAUDE.md").content.toString(), "~/.claude/rules");
  });

  /** Verifies that two items landing on one file are refused, even when only the case differs */
  test("refuses two items that deploy the same path", () => {
    const items = { "instructions:global": { scope: "global" }, "template:claude": { scope: "global" } };
    const { errors } = resolveFor(items, ...Object.keys(items));
    assert.match(errors.join(), /instructions:global and template:claude both deploy \.claude\/claude\.md/);
  });

  /** Verifies that an item for another tool is skipped with a note */
  test("skips an item that does not support the tool", () => {
    const result = resolveFor({ "agent:other": { targets: ["vibe"] } }, "agent:other");
    assert.deepEqual(result.errors, []);
    assert.equal(result.files.size, 0);
    assert.match(result.infos.join(), /skipped, no support for claude: agent:other/);
  });

  /** Verifies that an unknown item is an error */
  test("refuses an unknown item", () => {
    assert.match(resolveFor({}, "agent:ghost").errors.join(), /global: unknown item agent:ghost/);
  });
});
