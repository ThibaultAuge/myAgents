import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { loadCatalog } from "../lib/catalog.mjs";
import { loadConfig } from "../lib/config.mjs";
import { UserError } from "../lib/util.mjs";
import { itemText, tempDir, write, writeCatalog, writeItem, writeJson } from "./helpers.mjs";

/** Loads a configuration and returns it with the problems found. */
function configOf(t, shared, local) {
  const root = tempDir(t);
  writeJson(path.join(root, "loadout.config.json"), { source: "private", ...shared });
  if (local) writeJson(path.join(root, "loadout.local.json"), local);
  const errors = [];
  return { config: loadConfig(root, errors), errors };
}

/** Requires exactly one problem, which matches the pattern. */
function assertOnly(errors, pattern) {
  assert.equal(errors.length, 1, errors.join("\n"));
  assert.match(errors[0], pattern);
}

const PROJECT = { repo: "github.com/acme/app", tools: ["claude"] };

describe("configuration", () => {
  /** Verifies that team and personal entries of one project are merged */
  test("merges both files", (t) => {
    const dir = tempDir(t);
    const { config, errors } = configOf(
      t,
      { bundles: { kit: ["agent:alpha"] }, projects: { app: { ...PROJECT, shared: ["skill:doc"], local: ["agent:a"] } } },
      { global: { tools: ["claude"], use: ["bundle:kit"] }, everywhere: ["rule:r"], projects: { app: { path: dir, local: ["agent:b"] } } },
    );
    assert.deepEqual(errors, []);
    const app = config.projects.get("app");
    assert.equal(app.path, dir);
    assert.deepEqual(app.shared, ["skill:doc"]);
    assert.deepEqual(app.local, ["agent:a", "agent:b"]);
    assert.deepEqual(config.everywhere, ["rule:r"]);
    assert.deepEqual(config.global, { tools: ["claude"], use: ["bundle:kit"] });
  });

  /** Verifies that the personal file is optional and then selects nothing personal */
  test("works without the personal file", (t) => {
    const { config, errors } = configOf(t, { projects: { app: PROJECT } });
    assert.deepEqual(errors, []);
    assert.equal(config.global, null);
    assert.deepEqual(config.everywhere, []);
    assert.equal(config.projects.get("app").path, undefined);
  });

  /** Verifies that the committed file refuses paths that exist on one machine only */
  test("refuses absolute paths in the committed file", (t) => {
    for (const bad of ["C:/web/app", "D:\\web\\app", "/home/me/app", "~/app"]) {
      const { errors } = configOf(t, { projects: { app: { ...PROJECT, repo: bad } } });
      assertOnly(errors, /path on one machine/);
    }
  });

  /** Verifies that a "path" key in the committed file is refused even when relative */
  test("refuses a path key in the committed file", (t) => {
    assertOnly(configOf(t, { projects: { app: { ...PROJECT, path: "app" } } }).errors, /projects\.app: unknown key "path"/);
  });

  /** Verifies that misspelled keys are reported at every level of both files */
  test("reports unknown keys", (t) => {
    const cases = [
      [{ bundle: {} }, {}, /loadout\.config\.json: unknown key "bundle"/],
      [{ projects: { app: { ...PROJECT, locals: [] } } }, {}, /projects\.app: unknown key "locals"/],
      [{}, { everywere: [] }, /loadout\.local\.json: unknown key "everywere"/],
      [{}, { global: { tools: ["claude"], uses: [] } }, /global: unknown key "uses"/],
      [{ projects: { app: PROJECT } }, { projects: { app: { shared: [] } } }, /projects\.app: unknown key "shared"/],
    ];
    for (const [shared, local, pattern] of cases) assertOnly(configOf(t, shared, local).errors, pattern);
  });

  /** Verifies that two projects cannot point to the same folder, however it is written */
  test("refuses duplicate project paths", (t) => {
    const dir = tempDir(t);
    const { errors } = configOf(t, {}, {
      projects: { one: { path: dir, tools: ["claude"] }, two: { path: dir + path.sep, tools: ["claude"] } },
    });
    assertOnly(errors, /one and two have the same path/);
  });

  /** Verifies that a relative project path is refused */
  test("refuses a relative project path", (t) => {
    assertOnly(configOf(t, {}, { projects: { app: { path: "web/app", tools: ["claude"] } } }).errors, /absolute path/);
  });

  /** Verifies that a team project without its repository is refused */
  test("requires the repository of a committed project", (t) => {
    assertOnly(configOf(t, { projects: { app: { tools: ["claude"] } } }).errors, /"repo" is required/);
  });

  /** Verifies that an unsupported, unknown, or missing tool is refused with its reason */
  test("refuses tools that cannot be used", (t) => {
    const withTools = (tools) => configOf(t, { projects: { app: { ...PROJECT, tools } } }).errors;
    assertOnly(withTools(["claude", "opencode"]), /"opencode" is not supported yet/);
    assertOnly(withTools(["claude", "cursor"]), /unknown tool "cursor"/);
    assertOnly(withTools([]), /at least one tool/);
  });

  /** Verifies that project and bundle names are limited to lowercase, digits, and dashes */
  test("refuses bad names", (t) => {
    for (const bad of ["My-App", "my_app", "../app", "app-"]) {
      assertOnly(configOf(t, { projects: { [bad]: PROJECT } }).errors, /invalid name/);
      assertOnly(configOf(t, { bundles: { [bad]: [] } }).errors, /invalid name/);
    }
  });

  /** Verifies that a source name able to leave the registry folder is refused */
  test("refuses a bad or missing source name", (t) => {
    for (const source of ["../evil", "My Source", undefined]) {
      assert.throws(() => configOf(t, { source }), { constructor: UserError, message: /invalid "source"/ });
    }
  });

  /** Verifies that a wrong value type is reported instead of crashing */
  test("reports wrong value types", (t) => {
    assertOnly(configOf(t, { bundles: { kit: "agent:alpha" } }).errors, /bundles\.kit: expected a list of strings/);
    assertOnly(configOf(t, { projects: [] }).errors, /projects: expected an object/);
    assertOnly(configOf(t, {}, { everywhere: [1] }).errors, /everywhere: expected a list of strings/);
  });

  /** Verifies that a missing or malformed committed file stops with a clear message */
  test("refuses a missing or malformed file", (t) => {
    const root = tempDir(t);
    assert.throws(() => loadConfig(root, []), { constructor: UserError, message: /loadout\.config\.json is missing/ });
    write(path.join(root, "loadout.config.json"), "{ oops");
    assert.throws(() => loadConfig(root, []), { constructor: UserError, message: /not valid JSON/ });
  });
});

/** Writes a valid catalog with one agent, applies `change`, and returns the problems found. */
function catalogErrors(t, change) {
  const root = tempDir(t);
  writeItem(root, "agent:alpha");
  writeCatalog(root, { "agent:alpha": {} });
  change(root);
  const errors = [];
  loadCatalog(root, errors);
  return errors;
}

describe("catalog", () => {
  /** Verifies that a skill is loaded with all its files and no problem */
  test("loads every file of a skill", (t) => {
    const root = tempDir(t);
    writeItem(root, "skill:writer");
    write(path.join(root, "items", "skills", "writer", "ref", "guide.md"), "Guide\n");
    writeCatalog(root, { "skill:writer": {} });
    const errors = [];
    const catalog = loadCatalog(root, errors);
    assert.deepEqual(errors, []);
    assert.deepEqual(catalog.get("skill:writer").files.map(({ name }) => name).sort(), ["SKILL.md", "ref/guide.md"]);
  });

  /** Verifies that files dropped by the operating system are neither reported nor deployed */
  test("ignores system files", (t) => {
    const root = tempDir(t);
    writeItem(root, "skill:writer");
    for (const folder of ["agents", "skills", "skills/writer"]) write(path.join(root, "items", folder, ".DS_Store"), "x");
    writeCatalog(root, { "skill:writer": {} });
    const errors = [];
    const catalog = loadCatalog(root, errors);
    assert.deepEqual(errors, []);
    assert.deepEqual(catalog.get("skill:writer").files.map(({ name }) => name), ["SKILL.md"]);
  });

  /** Verifies that a plain file where a skill folder belongs is reported */
  test("reports a plain file among the skills", (t) => {
    const errors = catalogErrors(t, (root) => write(path.join(root, "items", "skills", "writer.md"), "Lost\n"));
    assertOnly(errors, /items\/skills\/writer\.md: expected a folder/);
  });

  /** Verifies that an item listed without a file is reported */
  test("reports a missing file", (t) => {
    const errors = catalogErrors(t, (root) => writeCatalog(root, { "agent:alpha": {}, "agent:ghost": {} }));
    assertOnly(errors, /agent:ghost: listed in .* but has no file/);
  });

  /** Verifies that a file absent from the catalog is reported */
  test("reports an unlisted file", (t) => {
    assertOnly(catalogErrors(t, (root) => writeItem(root, "rule:stray")), /rule:stray: not listed/);
  });

  /** Verifies that item names are limited to lowercase letters, digits, and dashes */
  test("reports bad item names", (t) => {
    for (const name of ["Bad", "bad_name", "bad.name"]) {
      const errors = catalogErrors(t, (root) => {
        writeItem(root, `rule:${name}`);
        writeCatalog(root, { "agent:alpha": {}, [`rule:${name}`]: {} });
      });
      assertOnly(errors, /names use lowercase letters, digits, and dashes only/);
    }
  });

  /** Verifies that wrong catalog entries are reported one by one */
  test("reports wrong entries", (t) => {
    const cases = [
      [{ require: [] }, /unknown key "require"/],
      [{ targets: [] }, /no targets/],
      [{ targets: ["cursor"] }, /unknown target "cursor"/],
      [{ scope: "project" }, /scope can only be "global"/],
      [{ requires: ["agent:ghost"] }, /depends on unknown item agent:ghost/],
      [{ optional: ["agent:ghost"] }, /depends on unknown item agent:ghost/],
    ];
    for (const [entry, pattern] of cases) {
      assertOnly(catalogErrors(t, (root) => writeCatalog(root, { "agent:alpha": entry })), pattern);
    }
  });

  /** Verifies that a template must be declared as global */
  test("requires templates to be global", (t) => {
    const errors = catalogErrors(t, (root) => {
      writeItem(root, "template:profile");
      writeCatalog(root, { "agent:alpha": {}, "template:profile": {} });
    });
    assertOnly(errors, /template:profile: needs "scope": "global"/);
  });

  /** Verifies that an agent needs a frontmatter with its own name and a description */
  test("reports wrong frontmatters", (t) => {
    const cases = [
      ["No frontmatter\n", /no frontmatter/],
      [itemText("agent:other"), /frontmatter name is "other"/],
      ["---\nname: alpha\n---\n", /no description/],
    ];
    for (const [text, pattern] of cases) {
      assertOnly(catalogErrors(t, (root) => write(path.join(root, "items", "agents", "alpha.md"), text)), pattern);
    }
  });

  /** Verifies that a skill folder without SKILL.md is reported */
  test("reports a skill without SKILL.md", (t) => {
    const errors = catalogErrors(t, (root) => {
      write(path.join(root, "items", "skills", "writer", "notes.md"), "Notes\n");
      writeCatalog(root, { "agent:alpha": {}, "skill:writer": {} });
    });
    assertOnly(errors, /skill:writer: no SKILL\.md/);
  });

  /** Verifies that a misspelled placeholder is reported rather than deployed */
  test("reports unknown placeholders", (t) => {
    assertOnly(catalogErrors(t, (root) => writeItem(root, "agent:alpha", "See {{roots}}/x and {{root}}/y")), /\{\{roots\}\}/);
  });

  /** Verifies that a missing catalog stops with a clear message */
  test("refuses a missing catalog", (t) => {
    const remove = (root) => fs.rmSync(path.join(root, "items", "catalog.json"));
    assert.throws(() => catalogErrors(t, remove), { constructor: UserError, message: /catalog\.json is missing/ });
  });
});
