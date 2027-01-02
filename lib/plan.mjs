import fs from "node:fs";
import path from "node:path";
import { adapters } from "./adapters/index.mjs";
import { isOnlyBlocks, setBlock } from "./blocks.mjs";
import * as git from "./git.mjs";
import { readRegistries, sameEntries, serialize } from "./registry.mjs";
import { sameContent } from "./transaction.mjs";
import { UserError, assertInside, hash, isLinked, otherSpelling, pathKey, readOrNull, samePath } from "./util.mjs";

const INCLUDE = ".worktreeinclude";

/*
 * Every function here only reads. A plan holds the operations to apply, the state of each file,
 * and the conflicts; a plan with a conflict is never applied.
 */
const newPlan = (name) => ({ name, operations: [], changes: [], conflicts: [], warnings: [] });

/** Keeps the operations that change something, and turns impossible ones into conflicts. */
function finish(plan) {
  const useful = [];
  for (const operation of plan.operations) {
    const expected = readOrNull(operation.file);
    if (sameContent(expected, operation.content)) continue;
    try {
      assertInside(operation.guard, operation.file);
      useful.push({ ...operation, expected });
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      plan.conflicts.push(error.message);
    }
  }
  plan.operations = useful;
  return plan;
}

/** Identifies the repository of a folder, whatever the worktree. Null when there is none. */
export const repositoryKey = (dir) => (fs.existsSync(dir) && git.toplevel(dir) ? pathKey(git.commonDir(dir)) : null);

/**
 * Compares one folder with the wanted files and with the registry.
 * `skip` holds paths that must be left alone in this folder. `claimed` holds paths that only the
 * project's own registry vouches for: `force` does not delete them once modified.
 */
function compare(plan, { base, guard = base, wanted, known, foreign, force, skip = new Set(), claimed = new Set(), label = "", scope }) {
  const conflict = (rel, reason) => plan.conflicts.push(`${label}${rel}: ${reason}`);
  const note = (state, rel) => plan.changes.push({ state, path: label + rel });
  const act = (rel, content) => plan.operations.push({ file: path.join(base, rel), guard, content, scope });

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
    const registered = (known.get(rel) ?? known.get(otherSpelling(base, rel, known)))?.hash;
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
    if (wanted.has(rel) || skip.has(rel) || otherSpelling(base, rel, wanted)) continue;
    const current = inspect(rel);
    if (current === undefined || current === null) continue;
    if (guard === base && isLinked(base, rel)) {
      // A project's registry may come from a clone, along with a link that leads to another file.
      conflict(rel, "reached through a link, loadout deletes only its own files");
    } else if (current === registered || (force && !claimed.has(rel))) {
      act(rel, null);
      note("removed", rel);
    } else if (claimed.has(rel)) {
      conflict(rel, "listed by the project's registry, but different: delete it yourself if you do not need it");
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

/** With `tool`, only what was deployed for that tool is compared: the rest stays as it is. */
export function planGlobal({ home, source, files, force, tool }) {
  const plan = newPlan("global");
  const dir = path.join(home, ".loadout");
  const registry = readRegistries(dir, source, "global");
  const known = tool ? new Map([...registry.files].filter(([, entry]) => entry.tool === tool)) : registry.files;
  // Each tool's folder is its own guard, so a folder that is itself a link keeps working.
  for (const { roots } of Object.values(adapters)) {
    const folder = roots.global;
    const within = (map) => new Map([...map].filter(([rel]) => rel.startsWith(`${folder}/`)));
    compare(plan, {
      base: home,
      guard: path.join(home, folder),
      wanted: within(files),
      known: within(known),
      foreign: registry.foreign,
      force,
      scope: "global",
    });
  }
  const kept = [...registry.files].filter(([rel]) => !known.has(rel));
  const entries = new Map([...kept, ...entriesOf(files)]);
  if (!sameEntries(entries, registry.files)) {
    plan.operations.push({ file: registry.file, guard: dir, content: serialize(source, entries), scope: "global" });
  }
  return finish(plan);
}

/** Finds the project's repository and checks that it is the declared one. */
export function locateProject({ path: dir, repo, name }) {
  if (!fs.existsSync(dir)) throw new UserError(`project ${name}: ${dir} does not exist`);
  const top = git.toplevel(dir);
  if (!top || !samePath(top, dir)) throw new UserError(`project ${name}: ${dir} is not the root of a git repository`);
  if (repo) {
    const found = git.remotes(top);
    if (!found.map(git.normalizeRemote).includes(git.normalizeRemote(repo))) {
      throw new UserError(`project ${name}: ${dir} is not ${repo} (its remotes: ${found.map(git.printableRemote).join(", ") || "none"})`);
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
  if (!before && patterns.length === 0) return;
  const operation = { file, guard: common, content, label: "hides the local files from git" };
  // Files are hidden before they are written, and uncovered after they are deleted.
  const known = new Set(before?.toString("latin1").split("\n"));
  if (patterns.some((pattern) => !known.has(pattern))) plan.operations.unshift(operation);
  else plan.operations.push(operation);
}

/**
 * Makes new worktrees receive the local files: through `.worktreeinclude`, which Claude Code
 * reads, or through a git hook when the project commits its own `.worktreeinclude`.
 * Returns true when git must ignore `.worktreeinclude`.
 */
function planNewWorktrees(plan, { top, common, source, checkouts, wanted, known }) {
  const paths = [...wanted.keys()].sort();
  const list = path.join(common, "loadout", `${source}.files`);
  const hook = path.join(common, "hooks", "post-checkout");
  const isTracked = git.tracked(top, [INCLUDE]).size > 0;
  const customHooks = git.hooksPath(top);
  const currentHook = readOrNull(hook);
  const ownHook = currentHook !== null && KNOWN_HOOKS.includes(hash(currentHook));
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
    plan.operations.push({
      file,
      guard: checkout,
      content: blank ? null : content,
      scope: checkout === top ? undefined : "worktree",
      label: "copies the local files to new worktrees",
    });
    if (paths.length > 0 && isOnlyBlocks(content)) hide = true;
  }

  const useHook = needsHook && !customHooks && (!currentHook || ownHook);
  if (needsHook && !useHook) {
    const reason = customHooks ? "core.hooksPath is customized" : "a post-checkout hook already exists";
    plan.warnings.push(`new worktrees will not get the local files (${INCLUDE} is committed and ${reason}): run sync after creating one`);
  }
  // The hook copies from a snapshot: the checkout may hold another branch's version of a file.
  const snapshot = path.join(common, "loadout", `${source}.snapshot`);
  for (const rel of new Set([...paths, ...known.keys()])) {
    if (!wanted.has(rel) && otherSpelling(snapshot, rel, wanted)) continue;
    const content = useHook && wanted.has(rel) ? wanted.get(rel).content : null;
    plan.operations.push({ file: path.join(snapshot, rel), guard: common, content });
  }
  const content = useHook ? Buffer.from(`${paths.join("\n")}\n`) : null;
  plan.operations.push({ file: list, guard: common, content });
  const label = "git hook that copies the local files to new worktrees";
  if (useHook) plan.operations.push({ file: hook, guard: common, content: HOOK, mode: 0o755, label });
  else if (ownHook && !otherLists(common, source)) plan.operations.push({ file: hook, guard: common, content: null, label });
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
  from="\${list%.files}.snapshot"
  while IFS= read -r file; do
    if [ -e "$file" ] || [ ! -f "$from/$file" ]; then continue; fi
    # A branch may hold links: never write through one.
    step=$file
    while [ "$step" != . ] && [ ! -L "$step" ]; do step=$(dirname "$step"); done
    [ "$step" = . ] || continue
    # Nor copy what this branch's .gitignore would show to git.
    git check-ignore -q -- "$file" || continue
    mkdir -p "$(dirname "$file")" && cp "$from/$file" "$file"
  done < "$list"
done
exit 0
`);

/** Hooks that loadout may replace or delete. When HOOK changes, add the hash of the old one here. */
const KNOWN_HOOKS = [hash(HOOK)];

/**
 * Drops the paths reached through a link, which git refuses to look at. A link that stays inside
 * the checkout is a conflict: git would see the files under their real name.
 */
function withoutLinks(plan, checkout, paths, label = "") {
  return paths.filter((rel) => {
    if (!isLinked(checkout, rel)) return true;
    try {
      assertInside(checkout, path.join(checkout, rel));
      plan.conflicts.push(`${label}${rel}: reached through a link, git would see the real file`);
    } catch (error) {
      if (!(error instanceof UserError)) throw error; // `compare` reports links that lead outside.
    }
    return false;
  });
}

/** Refuses local files that git tracks, or that the project's own .gitignore makes visible. */
function checkHidden(plan, { checkout, common, paths, tracked, label = "" }) {
  const excluded = new Set(readOrNull(path.join(common, "info", "exclude"))?.toString("latin1").split(/\r?\n/));
  for (const rel of paths) {
    if (tracked.has(rel)) plan.conflicts.push(`${label}${rel}: local item, but git tracks this file in the project`);
  }
  for (const { path: rel, pattern, file, negated } of git.ignoreMatches(checkout, [...withoutLinks(plan, checkout, paths, label), INCLUDE])) {
    // What wins over our lines: the project's .gitignore files, and later lines of info/exclude.
    const isProjectFile = !path.isAbsolute(file) && path.posix.basename(file) === ".gitignore";
    const isLaterLine = path.basename(file) === "exclude" && excluded.has(`/${rel}`);
    if (!negated || !(isProjectFile || isLaterLine)) continue;
    const reason = `${file} makes it visible to git ("${pattern}")`;
    if (rel !== INCLUDE) plan.conflicts.push(`${label}${rel}: local item, but ${reason}`);
    else if (paths.length > 0) plan.warnings.push(`${label}${rel}: ${reason}, do not commit it`);
  }
}

/** Refuses shared files that git would not commit. */
function checkCommittable(plan, { top, paths, ownPatterns }) {
  for (const { path: rel, pattern, file, negated } of git.ignoreMatches(top, withoutLinks(plan, top, paths))) {
    const isOurs = ownPatterns.has(pattern) && path.basename(file) === "exclude";
    if (!negated && !isOurs) plan.conflicts.push(`${rel}: shared item, but ${file} ignores it ("${pattern}")`);
  }
}

/** Both registries together, without shared entries that spell a local path with another case. */
function mergeKnown(local, shared) {
  const spelling = new Map([...local.keys()].map((rel) => [rel.toLowerCase(), rel]));
  const isVariant = (rel) => (spelling.get(rel.toLowerCase()) ?? rel) !== rel;
  return new Map([...local, ...[...shared].filter(([rel]) => !isVariant(rel))]);
}

/** The tool folders of a checkout that are links to those of the configured checkout. */
const sharedFolders = (checkout, top) =>
  Object.values(adapters)
    .map(({ roots }) => roots.project)
    .filter((folder) => samePath(path.join(checkout, folder), path.join(top, folder)));

/** `wanted` is `{ shared, local }`; `guardCommit` is false when removing. */
export function planProject({ root, home, source, project, wanted, force, guardCommit = true }) {
  const plan = newPlan(project.name);
  const top = locateProject(project);
  // Its shared registry would be the global one.
  if (samePath(top, home)) throw new UserError("the home folder cannot be a project, use the global section");
  const common = git.commonDir(top);
  const shared = readRegistries(path.join(top, ".loadout"), source, "project");
  const local = readRegistries(path.join(common, "loadout"), source, "project");
  const foreign = new Map([...shared.foreign, ...local.foreign]);
  const localPaths = [...wanted.local.keys()].sort();

  const trackedLocal = git.tracked(top, [...localPaths, ...local.files.keys()]);
  checkHidden(plan, { checkout: top, common, paths: localPaths, tracked: trackedLocal });
  const ownPatterns = new Set([...local.files.keys()].map((rel) => `/${rel}`));
  const registryPath = `.loadout/${source}.lock.json`;
  const sharedPaths = wanted.shared.size > 0 ? [...wanted.shared.keys(), registryPath] : [];
  checkCommittable(plan, { top, paths: sharedPaths, ownPatterns });

  // Dropped local files that the project has since committed are now the project's own.
  const isManaged = (rel) => [shared.files, wanted.shared, wanted.local].some((map) => map.has(rel));
  const nowOwnedByProject = new Set([...trackedLocal].filter((rel) => !isManaged(rel)));

  const trackedShared = git.tracked(top, [...shared.files.keys()]);

  // The configured checkout: both modes together, so an item can move from one to the other.
  compare(plan, {
    base: top,
    wanted: new Map([...wanted.shared, ...wanted.local]),
    known: mergeKnown(local.files, shared.files),
    foreign,
    force,
    skip: nowOwnedByProject,
    claimed: new Set([...shared.files.keys()].filter((rel) => !local.files.has(rel) && !trackedShared.has(rel))),
  });

  // Other checkouts only need the local files: git brings the shared ones.
  const others = git.checkouts(top).filter((checkout) => !samePath(checkout, top));
  for (const checkout of others) {
    const label = `[${path.basename(checkout)}] `;
    const linked = sharedFolders(checkout, top);
    for (const folder of linked) plan.warnings.push(`${label}${folder} is the same folder through a link, left alone`);
    const isApart = (rel) => !linked.some((folder) => rel.startsWith(`${folder}/`));
    const apart = (map) => new Map([...map].filter(([rel]) => isApart(rel)));
    const paths = localPaths.filter(isApart);
    const skip = git.tracked(checkout, [...paths, ...apart(local.files).keys()]);
    for (const rel of skip) if (wanted.local.has(rel)) plan.warnings.push(`${label}${rel} is tracked by git there, left alone`);
    checkHidden(plan, { checkout, common, paths: paths.filter((rel) => !skip.has(rel)), tracked: new Set(), label });
    compare(plan, { base: checkout, wanted: apart(wanted.local), known: apart(local.files), foreign, force, skip, label, scope: "worktree" });
  }

  const hide = planNewWorktrees(plan, { top, common, source, checkouts: [top, ...others], wanted: wanted.local, known: local.files });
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
  return finish(plan);
}
