import assert from "node:assert/strict";
import path from "node:path";
import { describe, test } from "node:test";
import { frontmatter } from "../lib/adapters/common.mjs";
import { adapters } from "../lib/adapters/index.mjs";
import { loadCatalog } from "../lib/catalog.mjs";
import { loadConfig } from "../lib/config.mjs";
import { readRegistries } from "../lib/registry.mjs";
import { resolveProject } from "../lib/resolve.mjs";
import { UserError } from "../lib/util.mjs";
import { copyRealItems, realConfig, tempDir, write, writeItem, writeJson } from "./helpers.mjs";

const { claude, opencode, vibe } = adapters;
const ALL = ["claude", "opencode", "vibe"];

// --- Items built in memory -----------------------------------------------------------------------

/** Source of an agent. A null `tools` leaves the line out. */
const agentText = ({ description = "Fixture item", tools = "Read, Glob, Grep", model = "inherit", body = "Body\n" } = {}) =>
  ["---", "name: alpha", `description: ${description}`, `model: ${model}`, ...(tools === null ? [] : [`tools: ${tools}`]), "color: red", "---", body].join("\n");

const itemOf = (id, files, rest = {}) => {
  const [type, name] = id.split(":");
  return {
    id, type, name, targets: ALL, requires: [], optional: [], overrides: {}, models: {}, ...rest,
    files: Object.entries(files).map(([file, text]) => ({ name: file, content: Buffer.from(text) })),
  };
};
const agentOf = (source, rest) => itemOf("agent:alpha", { "alpha.md": agentText(source) }, rest);
const skillOf = (text, others = {}) => itemOf("skill:writer", { "SKILL.md": text, ...others });

/** Text of the first file rendered for a project. */
const rendered = (adapter, item, scope = "project") => adapter.render(item, scope)[0].content.toString("utf8");

/** Description of an OpenCode agent, whose YAML value is also a JSON string. */
const openCodeDescription = (text) => JSON.parse(/^description: (.*)$/m.exec(text)[1]);

/** Reads the small part of TOML that the adapter writes, and refuses what TOML refuses. */
function parseToml(text) {
  assert.doesNotMatch(text, /[\u0000-\u0008\u000b-\u001f\u007f]/, "TOML forbids raw control characters");
  const values = {};
  let rest = text;
  while (rest !== "") {
    const match = /^([a-z_]+) = (?:'''\n([\s\S]*?)'''|([["][^\n]*))\n/.exec(rest);
    assert.ok(match, `not a TOML pair: ${rest.slice(0, 80)}`);
    const [whole, key, literal, json] = match;
    assert.ok(!literal?.includes("'''"), "a literal string cannot hold its own delimiter");
    values[key] = literal ?? JSON.parse(json);
    rest = rest.slice(whole.length);
  }
  return values;
}

// --- Rendering -----------------------------------------------------------------------------------

const head = (...permissions) =>
  ["---", 'description: "Fixture item"', "mode: subagent", "permissions:", ...permissions, "---", "Body", ""].join("\n");
const DENY_ALL = '  - { action: "*", resource: "*", effect: deny }';
const READ = [
  '  - { action: read, resource: "*", effect: allow }',
  '  - { action: read, resource: "*.env", effect: ask }',
  '  - { action: read, resource: "*.env.*", effect: ask }',
  '  - { action: read, resource: "*.env.example", effect: allow }',
];
const allow = (action) => `  - { action: ${action}, resource: "*", effect: allow }`;
const ask = (action) => `  - { action: ${action}, resource: "*", effect: ask }`;
const edit = (resource, effect) => `  - { action: edit, resource: "${resource}", effect: ${effect} }`;
const EDIT = [
  allow("edit"),
  ...["*~*", "*:$*", "opencode.json*", ".opencode/*", ".claude/*", ".vibe/*"].map((path) => edit(path, "ask")),
  ...[".git", ".git/*", "*/.git", "*/.git/*"].map((path) => edit(path, "deny")),
];

describe("OpenCode agents", () => {
  /** Verifies that a read-only agent denies everything first, then allows reading and searching */
  test("renders a read-only agent", () => {
    assert.equal(rendered(opencode, agentOf()), head(DENY_ALL, ...READ, allow("glob"), allow("grep")));
  });

  /** Verifies that the shell and web pages ask first, for the agents that list them only */
  test("renders an agent with Bash and WebFetch", () => {
    const text = rendered(opencode, agentOf({ tools: "Read, Bash, WebFetch" }));
    assert.equal(text, head(DENY_ALL, ...READ, ask("shell"), ask("webfetch"), allow("execute")));
  });

  /** Verifies that Write and Edit, one permission in OpenCode, give one set of rules that protects git and the tools */
  test("gives the edit rules once for Write and Edit", () => {
    assert.equal(rendered(opencode, agentOf({ tools: "Write, Edit" })), head(DENY_ALL, ...EDIT));
  });

  /** Verifies that quotes and a colon in a description keep the frontmatter valid */
  test("quotes the description", () => {
    const text = rendered(opencode, agentOf({ description: `'Says "yes": then stops'` }));
    assert.equal(openCodeDescription(text), 'Says "yes": then stops');
  });
});

describe("Vibe agents", () => {
  /** Verifies that a read-only agent gets no shell, and no key that Vibe does not know */
  test("renders a read-only agent", () => {
    assert.deepEqual(parseToml(rendered(vibe, agentOf({ tools: "Read" }))), {
      agent_type: "subagent",
      description: "Fixture item",
      enabled_tools: ["read_file"],
      instructions: "Body\n",
    });
  });

  /** Verifies that each writing and shell tool is mapped to its Vibe name */
  test("maps the other tools", () => {
    const { enabled_tools: tools } = parseToml(rendered(vibe, agentOf({ tools: "Read, Write, Edit, Bash" })));
    assert.deepEqual(tools, ["read_file", "write_file", "edit", "bash"]);
  });

  /** Verifies that an agent losing its search tools is told so, unless it can search with the shell */
  test("warns an agent that cannot search", () => {
    const instructions = (tools) => parseToml(rendered(vibe, agentOf({ tools }))).instructions;
    assert.match(instructions("Read, Glob"), /^Body\n\n## Searching in this tool\n[\s\S]*your search was\npartial/);
    assert.equal(instructions("Read, Glob, Grep, Bash"), "Body\n");
  });

  /** Verifies that instructions survive whatever quotes and backslashes they hold */
  test("keeps the instructions unchanged", () => {
    const bodies = [
      'C:\\temp \\n "quoted" and \'single\'\n\n\tIndented, caf\u00e9\n',
      "Code:\n'''\nliteral \\d\n'''\n",
      "No final newline 'quoted'",
      "Ends with two ''",
    ];
    for (const body of bodies) assert.equal(parseToml(rendered(vibe, agentOf({ tools: "Read", body }))).instructions, body);
  });

  /** Verifies that a DEL character, which TOML forbids in any string, is escaped */
  test("escapes the DEL character", () => {
    assert.equal(parseToml(rendered(vibe, agentOf({ tools: "Read", body: "a\u007fb\n" }))).instructions, "a\u007fb\n");
  });

  /** Verifies that the catalog can give Vibe its own description, and only Vibe */
  test("uses the overridden description", () => {
    const item = agentOf({}, { overrides: { vibe: { description: 'Short "one"' } } });
    assert.equal(parseToml(rendered(vibe, item)).description, 'Short "one"');
    assert.equal(openCodeDescription(rendered(opencode, item)), "Fixture item");
  });
});

describe("unsupported items", () => {
  /** Verifies that web tools are refused for Vibe, whose subagents never get them */
  test("refuses web tools for Vibe only", () => {
    const item = agentOf({ tools: "Read, WebFetch" });
    assert.deepEqual(vibe.problems(item), ["no equivalent for the tool WebFetch"]);
    assert.deepEqual(opencode.problems(item), []);
  });

  /** Verifies that an agent that would silently get every tool is refused */
  test("refuses an agent without a tools list", () => {
    const item = agentOf({ tools: null });
    for (const adapter of [opencode, vibe]) assert.match(adapter.problems(item).join(), /no tools listed/);
    assert.deepEqual(claude.problems(item), []);
  });

  /** Verifies that Vibe accepts 200 characters of description, no more, unless overridden */
  test("limits the description for Vibe", () => {
    const long = { description: "x".repeat(201) };
    assert.deepEqual(vibe.problems(agentOf({ description: "x".repeat(200) })), []);
    assert.match(vibe.problems(agentOf(long)).join(), /description of 201 characters, over 200/);
    assert.deepEqual(vibe.problems(agentOf(long, { overrides: { vibe: { description: "Short" } } })), []);
    assert.deepEqual(opencode.problems(agentOf(long)), []);
  });

  /** Verifies that an agent is not ported without a setting that could restrict it */
  test("refuses an agent setting that it would ignore", () => {
    const item = itemOf("agent:alpha", { "alpha.md": agentText().replace("color: red", "disallowedTools: Bash") });
    for (const adapter of [opencode, vibe]) assert.deepEqual(adapter.problems(item), ["no equivalent for the setting disallowedTools"]);
    const quoted = itemOf("agent:alpha", { "alpha.md": agentText().replace("color: red", '"disallowedTools" : Bash') });
    assert.deepEqual(opencode.problems(quoted), ['no equivalent for the setting "disallowedTools"']);
  });

  /** Verifies that Vibe never gets an empty tool list, which it could read as no limit */
  test("refuses an agent left without any Vibe tool", () => {
    assert.deepEqual(vibe.problems(agentOf({ tools: "Glob, Grep" })), ["none of its tools exists in Vibe"]);
  });

  /** Verifies that Vibe accepts 65536 characters of instructions, and no more */
  test("limits the instructions for Vibe", () => {
    assert.deepEqual(vibe.problems(agentOf({ tools: "Read", body: "x".repeat(65_536) })), []);
    assert.match(vibe.problems(agentOf({ tools: "Read", body: "x".repeat(65_537) })).join(), /instructions over 65536/);
  });

  /** Verifies that types without an equivalent are refused, and portable ones accepted */
  test("refuses rules, instructions, and templates", () => {
    for (const adapter of [opencode, vibe]) {
      for (const type of ["rule", "instructions", "template"]) {
        assert.deepEqual(adapter.problems(itemOf(`${type}:a`, { "a.md": "Text\n" })), [`${type} items are not supported`]);
      }
      assert.deepEqual(adapter.problems(itemOf("context:a", { "a.md": "Text\n" })), []);
      assert.deepEqual(adapter.problems(skillOf("---\nname: writer\n---\n")), []);
    }
  });
});

describe("skills", () => {
  const BODY = "allowed-tools: this line of the body stays\n";
  const withGrants = (...grants) => ["---", "name: writer", ...grants, 'argument-hint: "[KEY]"', "---", BODY].join("\n");
  const LISTS = {
    "on one line": ["allowed-tools: Bash(git log:*), Read"],
    "as an indented list": ["allowed-tools:", "  - Bash(git log:*)", "  - Read"],
    "as a list without indentation": ["allowed-tools:", "- Bash(git log:*)", "- Read"],
  };

  /** Verifies that Claude permission patterns go away and everything else stays */
  test("drops allowed-tools for the other tools only", () => {
    for (const [form, grants] of Object.entries(LISTS)) {
      const item = skillOf(withGrants(...grants));
      for (const adapter of [opencode, vibe]) assert.equal(rendered(adapter, item), withGrants(), form);
      assert.equal(rendered(claude, item), withGrants(...grants), form);
    }
  });

  /** Verifies that the frontmatter stays closed when allowed-tools is its last key */
  test("keeps the end of the frontmatter after allowed-tools", () => {
    for (const [form, grants] of Object.entries(LISTS)) {
      const item = skillOf(["---", "name: writer", ...grants, "---", BODY].join("\n"));
      for (const adapter of [opencode, vibe]) assert.equal(rendered(adapter, item), `---\nname: writer\n---\n${BODY}`, form);
    }
  });

  /** Verifies that the companion files of a skill are deployed as they are */
  test("leaves the other files of a skill alone", () => {
    const guide = "---\nallowed-tools: Read\ntitle: Guide\n---\n";
    const files = opencode.render(skillOf("---\nname: writer\n---\n", { "ref/guide.md": guide }), "project");
    const file = files.find((entry) => entry.path === ".opencode/skills/writer/ref/guide.md");
    assert.equal(file.content.toString(), guide);
  });
});

// --- Paths ---------------------------------------------------------------------------------------

describe("paths", () => {
  const ROOTS = [
    [claude, "project", ".claude", ".claude"],
    [claude, "global", ".claude", "~/.claude"],
    [opencode, "project", ".opencode", ".opencode"],
    [opencode, "global", ".config/opencode", "~/.config/opencode"],
    [vibe, "project", ".vibe", ".vibe"],
    [vibe, "global", ".vibe", "~/.vibe"],
  ];

  /** Verifies that each tool gets its own folder, file extension, and root placeholder */
  test("renders destinations and the root placeholder", () => {
    for (const [adapter, scope, folder, root] of ROOTS) {
      const items = {
        [`agents/alpha.${adapter === vibe ? "toml" : "md"}`]: agentOf({ body: "See {{root}}/x and {{root}}/y\n" }),
        "context/a.md": itemOf("context:a", { "a.md": "See {{root}}/x and {{root}}/y\n" }),
        "skills/writer/SKILL.md": skillOf("---\nname: writer\n---\nSee {{root}}/x and {{root}}/y\n"),
      };
      for (const [rel, item] of Object.entries(items)) {
        const files = adapter.render(item, scope);
        assert.deepEqual(files.map((file) => file.path), [`${folder}/${rel}`]);
        assert.ok(files[0].content.toString().includes(`See ${root}/x and ${root}/y\n`), `${folder}/${rel}`);
        assert.equal(adapter.owns(files[0].path, scope), true, `${folder}/${rel}`);
      }
    }
  });

  /** Verifies that an adapter claims nothing out of its folder for the given scope */
  test("owns only what it can deploy", () => {
    const refused = [
      [opencode, "project", ".config/opencode/agents/a.md"],
      [opencode, "global", ".opencode/agents/a.md"],
      ...["project", "global"].flatMap((scope) => [
        [opencode, scope, ".opencode/../x"],
        [opencode, scope, ".config/opencode/../x"],
        [opencode, scope, `${opencode.roots[scope]}/opencode.json`],
        [opencode, scope, `${opencode.roots[scope]}x/agents/a.md`],
        [opencode, scope, ".claude/agents/a.md"],
        [vibe, scope, ".vibe/../x"],
        [vibe, scope, ".vibe/config.toml"],
        [vibe, scope, ".opencode/agents/a.md"],
      ]),
    ];
    for (const [adapter, scope, rel] of refused) assert.equal(adapter.owns(rel, scope), false, `${scope} ${rel}`);
  });

  /** Verifies that a registry is refused when it names a file of the other scope, or climbs out */
  test("registries accept only the folders of their scope", (t) => {
    const readWith = (rel, scope) => {
      const dir = tempDir(t);
      writeJson(path.join(dir, "private.lock.json"), { version: 1, source: "private", files: { [rel]: { item: "agent:a", tool: "opencode", hash: "x" } } });
      return [...readRegistries(dir, "private", scope).files.keys()];
    };
    for (const [rel, scope] of [[".opencode/agents/a.md", "project"], [".config/opencode/agents/a.md", "global"]]) {
      assert.deepEqual(readWith(rel, scope), [rel]);
    }
    const refused = [
      [".config/opencode/agents/a.md", "project"],
      [".opencode/agents/a.md", "global"],
      [".opencode/../x", "project"],
      [".opencode/agents/../../x", "project"],
    ];
    for (const [rel, scope] of refused) {
      assert.throws(() => readWith(rel, scope), { constructor: UserError, message: /invalid entry/ }, rel);
    }
  });
});

// --- Catalog -------------------------------------------------------------------------------------

/** Loads a catalog of one item. `text` replaces the source of an agent. */
function load(t, id, entry, { text, models } = {}) {
  const root = tempDir(t);
  writeItem(root, id);
  if (text) write(path.join(root, "items", "agents", "alpha.md"), text);
  writeJson(path.join(root, "items", "catalog.json"), { version: 1, models, items: { [id]: entry } });
  const errors = [];
  return { item: loadCatalog(root, errors).get(id), errors };
}

describe("catalog targets", () => {
  /** Verifies that what a tool cannot hold is reported with the item and the tool */
  test("reports the problems of each target", (t) => {
    assert.deepEqual(load(t, "rule:base", { targets: ALL }).errors, [
      "rule:base for opencode: rule items are not supported",
      "rule:base for vibe: rule items are not supported",
    ]);
    const { errors } = load(t, "agent:alpha", { targets: ALL }, { text: agentText({ tools: "Read, WebSearch" }) });
    assert.deepEqual(errors, ["agent:alpha for vibe: no equivalent for the tool WebSearch"]);
  });

  /** Verifies that each kind of wrong override is refused with its reason */
  test("refuses bad overrides", (t) => {
    const cases = [
      [{ claude: { description: "x" } }, /overrides\.claude: change the item itself/],
      [{ vibe: { description: "x" } }, /overrides\.vibe: not one of its targets/],
      [{ opencode: { tools: "Read" } }, /overrides\.opencode: unknown key "tools"/],
      [{ opencode: { description: "" } }, /overrides\.opencode\.description: expected a text/],
      [{ opencode: { model: 5 } }, /overrides\.opencode\.model: expected a text/],
    ];
    const targets = ["claude", "opencode"];
    const check = (id, overrides, pattern, options) => {
      const { errors } = load(t, id, { targets, overrides }, options);
      assert.equal(errors.length, 1, errors.join("\n"));
      assert.match(errors[0], pattern);
    };
    for (const [overrides, pattern] of cases) check("agent:alpha", overrides, pattern, { text: agentText() });
    check("skill:writer", { opencode: { description: "x" } }, /only agents can be overridden/);
  });

  /** Verifies that a model is written only when the catalog gives an equivalent for the tool */
  test("maps models, and lets an override win", (t) => {
    const modelsOf = (model, models, overrides) => {
      const { item, errors } = load(t, "agent:alpha", { targets: ALL, overrides }, { text: agentText({ model }), models });
      assert.deepEqual(errors, []);
      const line = /^model: (.*)$/m.exec(rendered(opencode, item));
      return [line ? JSON.parse(line[1]) : undefined, parseToml(rendered(vibe, item)).active_model];
    };
    const models = { haiku: { opencode: "acme/small" } };
    assert.deepEqual(modelsOf("inherit", models), [undefined, undefined]);
    assert.deepEqual(modelsOf("haiku"), [undefined, undefined], "no mapping at all");
    assert.deepEqual(modelsOf("haiku", models), ["acme/small", undefined], "mapped for one tool");
    const overrides = { opencode: { model: "acme/large" }, vibe: { model: "tiny" } };
    assert.deepEqual(modelsOf("haiku", models, overrides), ["acme/large", "tiny"]);
  });
});

// --- The real items ------------------------------------------------------------------------------

/** Loads the real items and bundles, with one project that uses the three tools. */
function loadReal(t) {
  const root = tempDir(t);
  copyRealItems(root);
  const app = { repo: "github.com/acme/app", tools: ALL, local: ["bundle:agents"] };
  writeJson(path.join(root, "loadout.config.json"), { ...realConfig(), projects: { app } });
  const errors = [];
  const catalog = loadCatalog(root, errors);
  const config = loadConfig(root, errors);
  assert.deepEqual(errors, []);
  return { catalog, config };
}

describe("the real items", () => {
  /** Verifies that every item renders to valid files for each tool it targets */
  test("render for each of their targets", (t) => {
    for (const item of loadReal(t).catalog.values()) {
      const main = item.files.find(({ name }) => name === "SKILL.md") ?? item.files[0];
      const source = main.content.toString("utf8");
      for (const tool of item.targets) {
        for (const scope of item.scope === "global" ? ["global"] : ["global", "project"]) {
          for (const file of adapters[tool].render(item, scope)) {
            const where = `${item.id} for ${tool}, ${scope}: ${file.path}`;
            const text = file.content.toString("utf8");
            assert.ok(!text.includes("{{"), where);
            if (!file.once) assert.ok(adapters[tool].owns(file.path, scope), where);
            if (file.path.endsWith(".toml")) {
              const { description, instructions } = parseToml(text);
              assert.ok(description.length > 0 && description.length <= 200, where);
              const own = instructions.split("\n## Searching in this tool\n")[0].trimEnd();
              assert.ok(source.replaceAll("{{root}}", `${scope === "global" ? "~/" : ""}.vibe`).trimEnd().endsWith(own), where);
            } else if (item.type === "skill" && file.path.endsWith("/SKILL.md")) {
              assert.equal(frontmatter(text)?.name, item.name, where);
            } else if (item.type === "agent") {
              assert.ok(frontmatter(text)?.description, where);
            }
          }
        }
      }
    }
  });

  /** Verifies that the agents bundle suits a project using the three tools */
  test("the agents bundle resolves for the three tools", (t) => {
    const { catalog, config } = loadReal(t);
    const { errors, local } = resolveProject(catalog, config, config.projects.get("app"));
    assert.deepEqual(errors, []);
    for (const tool of ALL) {
      const expected = config.bundles.get("agents").filter((id) => catalog.get(id).targets.includes(tool)).sort();
      const deployed = [...local.values()].filter((file) => file.tool === tool).map((file) => file.item).sort();
      assert.ok(expected.length > 0, tool);
      assert.deepEqual(deployed, expected, tool);
    }
  });
});
