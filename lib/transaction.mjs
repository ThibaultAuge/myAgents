import fs from "node:fs";
import path from "node:path";
import { UserError, assertInside, hash, pathKey, readJson, readOrNull } from "./util.mjs";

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

export const sameContent = (a, b) => a === b || Boolean(a && b && a.equals(b));

/** Replaces a file in one step, so an interruption never leaves half of it. */
function writeAtomic(file, content, mode) {
  const temporary = path.join(path.dirname(file), `.loadout-${process.pid}.tmp`);
  const wanted = mode ?? (fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : undefined);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temporary, content, { flag: "wx" });
    if (wanted !== undefined) fs.chmodSync(temporary, wanted);
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Applies `{ file, guard, content, mode }` operations, where a null content deletes the file.
 * `mode` is optional: an existing file keeps its own. `expected` is the content the plan was
 * computed from, when it must not have changed since. `scope` is "global" or "worktree", and tells
 * `planRestore` what to do when the guard folder has disappeared.
 * The previous state of every file is saved first, so `restore` can undo the whole run.
 * Returns the backup's name, or null when nothing had to change.
 */
export function apply(operations, { home, command }) {
  const changes = [];
  const seen = new Set();
  for (const { file, guard, content, mode, scope, expected } of operations) {
    const key = pathKey(file).toLowerCase();
    if (seen.has(key)) throw new UserError(`Two operations on ${file}, nothing was written`);
    seen.add(key);
    assertInside(guard, file);
    const before = readOrNull(file);
    if (sameContent(before, content)) continue;
    if (expected !== undefined && !sameContent(before, expected)) {
      throw new UserError(`${file} changed in the meantime, nothing was written: run the command again`);
    }
    changes.push({ file, guard, content, mode, scope, before });
  }
  if (changes.length === 0) return null;

  const name = new Date().toISOString().replace(/[-:]/g, "").replace(".", "-");
  const dir = path.join(backupsDir(home), name);
  fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
  fs.mkdirSync(dir, { mode: 0o700 });
  const files = changes.map(({ file, guard, content, scope, before }, index) => {
    const copy = before && String(index + 1).padStart(4, "0");
    if (copy) fs.writeFileSync(path.join(dir, copy), before);
    const mode = before ? fs.statSync(file).mode & 0o777 : undefined;
    return { file, guard, scope, copy, mode, after: content && hash(content) };
  });
  fs.writeFileSync(path.join(dir, "manifest.json"), `${JSON.stringify({ version: 1, command, files }, null, 2)}\n`);

  try {
    for (const { file, guard, content, mode } of changes) {
      assertInside(guard, file);
      if (content === null) {
        fs.rmSync(file);
        removeEmptyParents(file, guard);
      } else {
        writeAtomic(file, content, mode);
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

/**
 * Operations that bring back the state saved in a backup, and the files changed since then.
 * They run in the reverse order, so that local files are never visible to git in between.
 */
export function planRestore(home, name) {
  if (!listBackups(home).includes(name)) throw new UserError(`No backup named ${name}`);
  const dir = path.join(backupsDir(home), name);
  const manifest = readJson(path.join(dir, "manifest.json"));
  if (manifest?.version !== 1) throw new UserError(`Backup ${name} is incomplete`);
  const operations = [];
  const changed = [];
  const gone = new Set();
  const lostProjects = new Set();
  for (const { file, guard, scope, copy, mode, after } of manifest.files.toReversed()) {
    // The tool folders of the home directory are created again, the folders of projects are not.
    if (scope !== "global" && !fs.existsSync(guard)) {
      (scope === "worktree" ? gone : lostProjects).add(guard);
      continue;
    }
    assertInside(guard, file);
    const content = copy ? fs.readFileSync(path.join(dir, copy)) : null;
    const current = readOrNull(file);
    const state = current && hash(current);
    if (state !== after && state !== (content && hash(content))) changed.push(file);
    operations.push({ file, guard, content, mode, scope });
  }
  return { operations, changed, gone: [...gone], lostProjects: [...lostProjects] };
}
