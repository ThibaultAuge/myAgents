import fs from "node:fs";
import path from "node:path";
import { UserError, assertInside, hash, readJson, readOrNull } from "./util.mjs";

const backupsDir = (home) => path.join(home, ".loadout", "backups");

function removeEmptyParents(file, guard) {
  for (let dir = path.dirname(file); dir !== path.resolve(guard); dir = path.dirname(dir)) {
    if (path.dirname(dir) === dir) return;
    try {
      fs.rmdirSync(dir);
    } catch {
      return; // Not empty, or in use: leave it.
    }
  }
}

/**
 * Applies `{ file, guard, content }` operations, where a null content deletes the file.
 * The previous state of every file is saved first, so `restore` can undo the whole run.
 * Returns the backup's name, or null when nothing had to change.
 */
export function apply(operations, { home, command }) {
  const changes = [];
  const seen = new Set();
  for (const { file, guard, content } of operations) {
    if (seen.has(file)) throw new Error(`Two operations on ${file}`);
    seen.add(file);
    assertInside(guard, file);
    const before = readOrNull(file);
    if (before === content || (before && content && before.equals(content))) continue;
    changes.push({ file, guard, content, before });
  }
  if (changes.length === 0) return null;

  const name = new Date().toISOString().replace(/[-:]/g, "").replace(".", "-");
  const dir = path.join(backupsDir(home), name);
  fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
  fs.mkdirSync(dir, { mode: 0o700 });
  const files = changes.map(({ file, guard, content, before }, index) => {
    const copy = before && String(index + 1).padStart(4, "0");
    if (copy) fs.writeFileSync(path.join(dir, copy), before);
    return { file, guard, copy, after: content && hash(content) };
  });
  fs.writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify({ version: 1, command, files }, null, 2)}\n`);

  try {
    for (const { file, guard, content } of changes) {
      assertInside(guard, file);
      if (content === null) {
        fs.rmSync(file);
        removeEmptyParents(file, guard);
      } else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
    }
  } catch (error) {
    throw new UserError(`Stopped halfway: ${error.message}\nUndo with: loadout restore ${name}`);
  }
  return name;
}

export function listBackups(home) {
  const dir = backupsDir(home);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => /^[0-9TZ-]+$/.test(name)).sort() : [];
}

/** Operations that bring back the state saved in a backup, and the files changed since then. */
export function planRestore(home, name) {
  if (!listBackups(home).includes(name)) throw new UserError(`No backup named ${name}`);
  const dir = path.join(backupsDir(home), name);
  const manifest = readJson(path.join(dir, "manifest.json"));
  if (manifest?.version !== 1) throw new UserError(`Backup ${name} is incomplete`);
  const operations = [];
  const changed = [];
  for (const { file, guard, copy, after } of manifest.files) {
    assertInside(guard, file);
    const content = copy ? fs.readFileSync(path.join(dir, copy)) : null;
    const current = readOrNull(file);
    const state = current && hash(current);
    if (state !== after && state !== (content && hash(content))) changed.push(file);
    operations.push({ file, guard, content });
  }
  return { operations, changed };
}
