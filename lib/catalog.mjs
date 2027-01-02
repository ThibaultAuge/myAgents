import fs from "node:fs";
import path from "node:path";
import { TOOLS } from "./adapters/index.mjs";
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

/** Top-level `key: value` pairs of a Markdown frontmatter, or null without one. */
export function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!match) return null;
  const pairs = match[1].split("\n").map((row) => /^([A-Za-z][\w-]*):\s*(.*)$/.exec(row)).filter(Boolean);
  return Object.fromEntries(pairs.map(([, key, value]) => [key, value.replace(/^(["'])(.*)\1$/, "$2")]));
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
}

/** Loads and validates the items. Problems are appended to `errors`. */
export function loadCatalog(root, errors) {
  const raw = readJson(path.join(root, "items", "catalog.json"));
  if (!raw?.items) throw new UserError("items/catalog.json is missing or has no items");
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
    const { targets = [], scope, requires = [], optional = [] } = entry;
    for (const key of Object.keys(entry)) if (!KEYS.includes(key)) errors.push(`${id}: unknown key "${key}"`);
    if (targets.length === 0) errors.push(`${id}: no targets`);
    for (const tool of targets) if (!TOOLS.includes(tool)) errors.push(`${id}: unknown target "${tool}"`);
    if (scope !== undefined && scope !== "global") errors.push(`${id}: scope can only be "global"`);
    if (GLOBAL_ONLY.includes(source.type) && scope !== "global") errors.push(`${id}: needs "scope": "global"`);
    for (const other of [...requires, ...optional]) {
      if (!Object.hasOwn(raw.items, other)) errors.push(`${id}: depends on unknown item ${other}`);
    }
    catalog.set(id, { ...source, targets, scope, requires, optional });
  }
  return catalog;
}
