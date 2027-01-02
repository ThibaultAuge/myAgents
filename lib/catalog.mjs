import fs from "node:fs";
import path from "node:path";
import { frontmatter } from "./adapters/common.mjs";
import { adapters } from "./adapters/index.mjs";
import { NAME, SYSTEM_FILES, UserError, isSafeRelative, normalize, readJson } from "./util.mjs";

const FOLDERS = {
  agent: "agents",
  rule: "rules",
  skill: "skills",
  context: "context",
  instructions: "instructions",
  template: "templates",
};
const GLOBAL_ONLY = ["instructions", "template"];
const KEYS = ["targets", "scope", "requires", "optional", "overrides"];
const OVERRIDES = ["description", "model"];

/** Regular files only: a link could bring a private file into a project. */
function listFiles(dir, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).filter(({ name }) => !SYSTEM_FILES.includes(name)).flatMap((entry) => {
    const name = prefix + entry.name;
    if (!entry.isDirectory() && !entry.isFile()) throw new UserError(`${path.join(dir, entry.name)}: links are not allowed in items`);
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), `${name}/`) : [name];
  });
}

/** Reads the items present on disk, keyed by `type:name`. */
function readSources(root, errors) {
  const sources = new Map();
  for (const [type, folder] of Object.entries(FOLDERS)) {
    const dir = path.join(root, "items", folder);
    if (!fs.existsSync(dir)) continue;
    const isSkill = type === "skill";
    for (const found of fs.readdirSync(dir, { withFileTypes: true })) {
      const entry = found.name;
      if (SYSTEM_FILES.includes(entry)) continue;
      if (isSkill ? !found.isDirectory() : !found.isFile() || !entry.endsWith(".md")) {
        errors.push(`items/${folder}/${entry}: expected a ${isSkill ? "folder" : "Markdown file"}`);
        continue;
      }
      const name = isSkill ? entry : entry.replace(/\.md$/, "");
      const files = (isSkill ? listFiles(path.join(dir, entry)) : [entry]).map((file) => ({
        name: file,
        content: normalize(fs.readFileSync(path.join(dir, isSkill ? entry : "", file))),
      }));
      sources.set(`${type}:${name}`, { id: `${type}:${name}`, type, name, files });
    }
  }
  return sources;
}

function checkSource(item, errors) {
  if (!NAME.test(item.name)) errors.push(`${item.id}: names use lowercase letters, digits, and dashes only`);
  for (const { name, content } of item.files) {
    if (!isSafeRelative(name)) errors.push(`${item.id}: unsupported file name "${name}"`);
    const unknown = /\{\{(?!root\}\})[a-z]+\}\}/.exec(content.toString("utf8"));
    if (unknown) errors.push(`${item.id}: unknown placeholder ${unknown[0]} in ${name}`);
  }
  if (item.type !== "agent" && item.type !== "skill") return;
  const main = item.type === "agent" ? item.files[0] : item.files.find((file) => file.name === "SKILL.md");
  const meta = main && frontmatter(main.content.toString("utf8"));
  if (!meta) return errors.push(`${item.id}: ${main ? "no frontmatter" : "no SKILL.md"}`);
  if (meta.name !== item.name) errors.push(`${item.id}: frontmatter name is "${meta.name ?? ""}"`);
  if (!meta.description) errors.push(`${item.id}: no description`);
  // Only plain one-line values are read, so that every tool gets the same text.
  else if (/^[>|]|\\/.test(meta.description)) errors.push(`${item.id}: write the description on one line, without backslashes`);
}

/** Checks an item against each tool it targets, and what the catalog overrides for that tool. */
function checkTargets(item, errors) {
  for (const tool of item.targets) {
    if (!Object.hasOwn(adapters, tool)) errors.push(`${item.id}: unknown target "${tool}"`);
    else for (const problem of adapters[tool].problems(item)) errors.push(`${item.id} for ${tool}: ${problem}`);
  }
  for (const [tool, values] of Object.entries(item.overrides)) {
    const where = `${item.id}: overrides.${tool}`;
    if (item.type !== "agent") errors.push(`${where}: only agents can be overridden`);
    if (tool === "claude") errors.push(`${where}: change the item itself`);
    else if (!item.targets.includes(tool)) errors.push(`${where}: not one of its targets`);
    for (const [key, value] of Object.entries(values ?? {})) {
      if (!OVERRIDES.includes(key)) errors.push(`${where}: unknown key "${key}"`);
      else if (typeof value !== "string" || value === "") errors.push(`${where}.${key}: expected a text`);
    }
  }
}

/** Loads and validates the items. Problems are appended to `errors`. */
export function loadCatalog(root, errors) {
  const raw = readJson(path.join(root, "items", "catalog.json"));
  if (!raw?.items) throw new UserError("items/catalog.json is missing or has no items");
  for (const [name, tools] of Object.entries(raw.models ?? {})) {
    for (const [tool, model] of Object.entries(tools ?? {})) {
      const isValid = tool !== "claude" && Object.hasOwn(adapters, tool) && typeof model === "string" && model !== "";
      if (!isValid) errors.push(`items/catalog.json models.${name}.${tool}: expected a tool other than claude, and a text`);
    }
  }
  const sources = readSources(root, errors);
  const catalog = new Map();
  for (const [id, source] of sources) {
    checkSource(source, errors);
    if (!Object.hasOwn(raw.items, id)) errors.push(`${id}: not listed in items/catalog.json`);
  }
  for (const [id, entry] of Object.entries(raw.items)) {
    const source = sources.get(id);
    if (!source) {
      errors.push(`${id}: listed in items/catalog.json but has no file`);
      continue;
    }
    const { targets = [], scope, requires = [], optional = [], overrides = {} } = entry;
    for (const key of Object.keys(entry)) if (!KEYS.includes(key)) errors.push(`${id}: unknown key "${key}"`);
    if (targets.length === 0) errors.push(`${id}: no targets`);
    if (scope !== undefined && scope !== "global") errors.push(`${id}: scope can only be "global"`);
    if (GLOBAL_ONLY.includes(source.type) && scope !== "global") errors.push(`${id}: needs "scope": "global"`);
    for (const other of [...requires, ...optional]) {
      if (!Object.hasOwn(raw.items, other)) errors.push(`${id}: depends on unknown item ${other}`);
    }
    const item = { ...source, targets, scope, requires, optional, overrides, models: raw.models ?? {} };
    checkTargets(item, errors);
    catalog.set(id, item);
  }
  return catalog;
}
