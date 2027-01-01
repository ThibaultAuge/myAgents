import fs from "node:fs";
import path from "node:path";
import { isOnlyBlocks, setBlock } from "./blocks.mjs";
import * as git from "./git.mjs";
import { readRegistries, sameEntries, serialize } from "./registry.mjs";
import { UserError, assertInside, hash, readOrNull, samePath } from "./util.mjs";

const INCLUDE = ".worktreeinclude";

/*
 * Every function here only reads. A plan holds the operations to apply, the state of each file,
 * and the conflicts; a plan with a conflict is never applied.
 */
const newPlan = (name) => ({ name, operations: [], changes: [], conflicts: [], warnings: [] });

/**
 * Compares one folder with the wanted files and with the registry.
 * `skip` holds paths that must be left alone in this folder.
 */
function compare(plan, { base, guard = base, wanted, known, foreign, force, skip = new Set(), label = "" }) {
  const conflict = (rel, reason) => plan.conflicts.push(`${label}${rel}: ${reason}`);
  const note = (state, rel) => plan.changes.push({ state, path: label + rel });
  const act = (rel, content) => plan.operations.push({ file: path.join(base, rel), guard, content });

  const inspect = (rel) => {
    const file = path.join(base, rel);
    try {
      assertInside(guard, file);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      conflict(rel, error.message);
      return undefined;
    }
    const content = readOrNull(file);
    return content && hash(content);
  };

  for (const [rel, file] of wanted) {
    if (skip.has(rel)) continue;
    const owner = foreign.get(rel);
    if (owner) {
      conflict(rel, `already deployed by "${owner}", remove it from one of the two sources`);
      continue;
    }
    const current = inspect(rel);
    if (current === undefined) continue;
    const registered = known.get(rel)?.hash;
    if (file.once) {
      if (current === null) {
        act(rel, file.content);
        note("created", rel);
      }
    } else if (current === hash(file.content)) {
      note(registered ? "unchanged" : "adopted", rel);
    } else if (current === null) {
      act(rel, file.content);
      note(registered ? "missing" : "created", rel);
    } else if (current === registered || force) {
      act(rel, file.content);
      note("updated", rel);
    } else {
      conflict(rel, registered ? "modified since it was deployed" : "exists and was not deployed by loadout");
    }
  }

  for (const [rel, { hash: registered }] of known) {
    if (wanted.has(rel) || skip.has(rel)) continue;
    const current = inspect(rel);
    if (current === undefined || current === null) continue;
    if (current === registered || force) {
      act(rel, null);
      note("removed", rel);
    } else {
      conflict(rel, "no longer selected, but modified since it was deployed");
    }
  }
}

const entriesOf = (wanted) =>
  new Map([...wanted].filter(([, file]) => !file.once).map(([rel, { item, tool, content }]) => [
    rel,
    { item, tool, hash: hash(content) },
  ]));

export function planGlobal({ home, source, files, force }) {
  const plan = newPlan("global");
  const dir = path.join(home, ".loadout");
  const registry = readRegistries(dir, source);
  // Each tool's folder is its own guard, so a folder that is itself a link keeps working.
  const folders = new Set([...files.keys(), ...registry.files.keys()].map((rel) => rel.split("/")[0]));
  for (const folder of folders) {
    const within = (map) => new Map([...map].filter(([rel]) => rel.startsWith(`${folder}/`)));
    compare(plan, {
      base: home,
      guard: path.join(home, folder),
      wanted: within(files),
      known: within(registry.files),
      foreign: registry.foreign,
      force,
    });
  }
  const entries = entriesOf(files);
  if (!sameEntries(entries, registry.files)) {
    plan.operations.push({ file: registry.file, guard: dir, content: serialize(source, entries) });
  }
  return plan;
}

/** Finds the project's repository and checks that it is the declared one. */
export function locateProject({ path: dir, repo, name }) {
  if (!fs.existsSync(dir)) throw new UserError(`project ${name}: ${dir} does not exist`);
  const top = git.toplevel(dir);
  if (!top || !samePath(top, dir)) throw new UserError(`project ${name}: ${dir} is not the root of a git repository`);
  if (repo) {
    const found = git.remotes(top).map(git.normalizeRemote);
    if (!found.includes(git.normalizeRemote(repo))) {
      throw new UserError(`project ${name}: ${dir} is not ${repo} (its remotes: ${found.join(", ") || "none"})`);
    }
  }
  return top;
}

/** Refuses a shared deployment that colleagues could not reproduce, or that would go back in time. */
function checkSourceCommit(plan, { root, deployed, force }) {
  const head = git.head(root);
  const main = git.remoteMain(root);
  if (!main || !git.isAncestor(root, head, main)) {
    plan.conflicts.push("shared items deploy only from a commit that is on the remote main branch of this repository");
  }
  if (git.isDirty(root, ["items", "lib", "bin", "loadout.config.json"])) {
    plan.conflicts.push("shared items deploy only without uncommitted changes in this repository");
  }
  if (deployed && deployed !== head && !git.isAncestor(root, deployed, head)) {
    if (!git.hasCommit(root, deployed)) {
      if (!force) plan.conflicts.push(`shared items come from commit ${deployed.slice(0, 10)}, unknown here: pull first`);
    } else if (git.isAncestor(root, head, deployed)) {
      plan.conflicts.push("shared items were deployed from a newer commit: pull first");
    } else if (!force) {
      plan.conflicts.push("shared items were deployed from a commit that diverged from this one");
    }
  }
  return head;
}

function planExclude(plan, { common, source, patterns }) {
  const file = path.join(common, "info", "exclude");
  const before = readOrNull(file);
  const content = setBlock(before, source, patterns, file);
  if (before || patterns.length > 0) plan.operations.push({ file, guard: common, content });
}

/**
 * Makes new worktrees receive the local files: through `.worktreeinclude`, which Claude Code
 * reads, or through a git hook when the project commits its own `.worktreeinclude`.
 * Returns true when git must ignore `.worktreeinclude`.
 */
function planNewWorktrees(plan, { top, common, source, checkouts, paths }) {
  const list = path.join(common, "loadout", `${source}.files`);
  const hook = path.join(common, "hooks", "post-checkout");
  const isTracked = git.tracked(top, [INCLUDE]).size > 0;
  const customHooks = git.hooksPath(top);
  const currentHook = readOrNull(hook);
  const ownHook = currentHook?.equals(HOOK) ?? false;
  const needsHook = isTracked && paths.length > 0;
  let hide = false;

  for (const checkout of checkouts) {
    if (git.tracked(checkout, [INCLUDE]).size > 0) continue;
    const file = path.join(checkout, INCLUDE);
    assertInside(checkout, file);
    const before = readOrNull(file);
    if (!before && paths.length === 0) continue;
    const content = setBlock(before, source, paths.map((rel) => `/${rel}`), file);
    const blank = content.toString("latin1").trim() === "";
    plan.operations.push({ file, guard: checkout, content: blank ? null : content });
    if (!blank && isOnlyBlocks(content)) hide = true;
  }

  const useHook = needsHook && !customHooks && (!currentHook || ownHook);
  if (needsHook && !useHook) {
    const reason = customHooks ? "core.hooksPath is customized" : "a post-checkout hook already exists";
    plan.warnings.push(`new worktrees will not get the local files (${INCLUDE} is committed and ${reason}): run sync after creating one`);
  }
  const content = useHook ? Buffer.from(`${[top.replaceAll("\\", "/"), ...paths].join("\n")}\n`) : null;
  plan.operations.push({ file: list, guard: common, content });
  if (useHook) plan.operations.push({ file: hook, guard: common, content: HOOK });
  else if (ownHook && !otherLists(common, source)) plan.operations.push({ file: hook, guard: common, content: null });
  return hide;
}

const otherLists = (common, source) => {
  const dir = path.join(common, "loadout");
  return fs.existsSync(dir) && fs.readdirSync(dir).some((name) => name.endsWith(".files") && name !== `${source}.files`);
};

const HOOK = Buffer.from(`#!/bin/sh
# Installed by loadout: copies local-only files into a new worktree. Managed file, do not edit.
case "$1" in *[!0]*) exit 0 ;; esac
common=$(git rev-parse --git-common-dir) || exit 0
[ "$(git rev-parse --git-dir)" = "$common" ] && exit 0
for list in "$common"/loadout/*.files; do
  [ -f "$list" ] || continue
  {
    IFS= read -r from
    while IFS= read -r file; do
      if [ -e "$file" ] || [ ! -f "$from/$file" ]; then continue; fi
      mkdir -p "$(dirname "$file")" && cp "$from/$file" "$file"
    done
  } < "$list"
done
exit 0
`);

/** `wanted` is `{ shared, local }`; `guardCommit` is false when removing. */
export function planProject({ root, source, project, wanted, force, guardCommit = true }) {
  const plan = newPlan(project.name);
  const top = locateProject(project);
  const common = git.commonDir(top);
  const shared = readRegistries(path.join(top, ".loadout"), source);
  const local = readRegistries(path.join(common, "loadout"), source);
  const foreign = new Map([...shared.foreign, ...local.foreign]);
  const localPaths = [...wanted.local.keys()].sort();

  const trackedLocal = git.tracked(top, [...localPaths, ...local.files.keys()]);
  for (const rel of localPaths) {
    if (trackedLocal.has(rel)) plan.conflicts.push(`${rel}: local item, but git tracks this file in the project`);
  }
  const ownPatterns = new Set([...local.files.keys()].map((rel) => `/${rel}`));
  const registryPath = `.loadout/${source}.lock.json`;
  const sharedPaths = wanted.shared.size > 0 ? [...wanted.shared.keys(), registryPath] : [];
  for (const { path: rel, pattern, file } of git.ignored(top, sharedPaths)) {
    if (ownPatterns.has(pattern) && file.endsWith("exclude")) continue;
    plan.conflicts.push(`${rel}: shared item, but ${file} ignores it ("${pattern}")`);
  }

  // The configured checkout: both modes together, so an item can move from one to the other.
  compare(plan, {
    base: top,
    wanted: new Map([...wanted.shared, ...wanted.local]),
    known: new Map([...local.files, ...shared.files]),
    foreign,
    force,
    // Dropped local files that the project has since committed are now the project's own.
    skip: new Set([...trackedLocal].filter((rel) => ![shared.files, wanted.shared, wanted.local].some((map) => map.has(rel)))),
  });

  // Other checkouts only need the local files: git brings the shared ones.
  const others = git.checkouts(top).filter((checkout) => !samePath(checkout, top));
  for (const checkout of others) {
    const label = `[${path.basename(checkout)}] `;
    const skip = git.tracked(checkout, [...localPaths, ...local.files.keys()]);
    for (const rel of skip) if (wanted.local.has(rel)) plan.warnings.push(`${label}${rel} is tracked by git there, left alone`);
    compare(plan, { base: checkout, wanted: wanted.local, known: local.files, foreign, force, skip, label });
  }

  const hide = planNewWorktrees(plan, { top, common, source, checkouts: [top, ...others], paths: localPaths });
  planExclude(plan, {
    common,
    source,
    patterns: [...localPaths.map((rel) => `/${rel}`), ...(hide ? [`/${INCLUDE}`] : [])],
  });

  const localEntries = entriesOf(wanted.local);
  if (!sameEntries(localEntries, local.files)) {
    plan.operations.push({ file: local.file, guard: common, content: serialize(source, localEntries) });
  }
  const sharedEntries = entriesOf(wanted.shared);
  const sharedTouched =
    !sameEntries(sharedEntries, shared.files) ||
    plan.operations.some(({ file }) => [...wanted.shared.keys()].some((rel) => file === path.join(top, rel)));
  if (sharedTouched) {
    const commit = guardCommit ? checkSourceCommit(plan, { root, deployed: shared.commit, force }) : shared.commit;
    plan.operations.push({ file: shared.file, guard: top, content: serialize(source, sharedEntries, commit) });
  }
  return plan;
}
