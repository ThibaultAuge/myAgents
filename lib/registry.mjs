import fs from "node:fs";
import path from "node:path";
import { adapters } from "./adapters/index.mjs";
import { NAME, UserError, isSafeRelative, readJson } from "./util.mjs";

const SUFFIX = ".lock.json";

/**
 * Reads what one source deployed. A shared registry comes from the project's repository, so its
 * paths are not trusted: anything that no adapter could have deployed is refused.
 */
function readRegistry(file, scope) {
  const raw = readJson(file);
  if (raw === null) return { files: new Map(), commit: null };
  if (raw.version !== 1 || typeof raw.files !== "object" || raw.files === null) {
    throw new UserError(`${file}: unsupported registry format`);
  }
  const seen = new Set();
  for (const [rel, entry] of Object.entries(raw.files)) {
    if (seen.has(rel.toLowerCase())) throw new UserError(`${file}: ${JSON.stringify(rel)} is listed twice`);
    seen.add(rel.toLowerCase());
    const owned = Object.values(adapters).some((adapter) => adapter.owns(rel, scope));
    if (!isSafeRelative(rel) || !owned || typeof entry?.hash !== "string") throw new UserError(`${file}: invalid entry ${JSON.stringify(rel)}`);
  }
  if (raw.commit !== undefined && !/^[0-9a-f]{40,64}$/.test(raw.commit)) throw new UserError(`${file}: invalid commit`);
  return { files: new Map(Object.entries(raw.files)), commit: raw.commit ?? null };
}

/** The registry of `source` in `dir`, and the files that other sources own there. */
export function readRegistries(dir, source, scope) {
  const foreign = new Map();
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const other = name.endsWith(SUFFIX) ? name.slice(0, -SUFFIX.length) : "";
    if (!NAME.test(other) || other === source) continue;
    for (const rel of readRegistry(path.join(dir, name), scope).files.keys()) foreign.set(rel, other);
  }
  const file = path.join(dir, source + SUFFIX);
  return { file, foreign, ...readRegistry(file, scope) };
}

export function sameEntries(a, b) {
  return a.size === b.size && [...a].every(([rel, entry]) => {
    const other = b.get(rel);
    return other && other.hash === entry.hash && other.item === entry.item && other.tool === entry.tool;
  });
}

/** Content of a registry file, or null when nothing is deployed any more. */
export function serialize(source, entries, commit) {
  if (entries.size === 0) return null;
  const files = Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1)));
  return Buffer.from(`${JSON.stringify({ version: 1, source, ...(commit && { commit }), files }, null, 2)}\n`);
}
