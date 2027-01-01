import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SYSTEM_FILES, UserError, samePath } from "./util.mjs";

// Windows looks for git.exe in the working directory first: never start from a project's folder.
const SAFE_DIR = path.dirname(fileURLToPath(import.meta.url));

function run(dir, args, input) {
  const env = { ...process.env };
  // Set by git hooks: they would point every command at the wrong repository.
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_PREFIX"]) delete env[name];
  const result = spawnSync("git", ["-C", path.resolve(dir), ...args], { cwd: SAFE_DIR, input, env, encoding: "utf8", windowsHide: true });
  if (result.error) throw new UserError(`Cannot run git: ${result.error.message}`);
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function must(dir, args) {
  const { code, out, err } = run(dir, args);
  if (code !== 0) throw new UserError(`git ${args[0]} failed in ${dir}: ${err.trim()}`);
  return out;
}

const line = (text) => text.replace(/\r?\n$/, "");

export function toplevel(dir) {
  const { code, out } = run(dir, ["rev-parse", "--show-toplevel"]);
  return code === 0 && line(out) ? path.resolve(line(out)) : null;
}

export const commonDir = (dir) => path.resolve(dir, line(must(dir, ["rev-parse", "--git-common-dir"])));

export function remotes(dir) {
  const { out } = run(dir, ["config", "--get-regexp", String.raw`^remote\..*\.url$`]);
  return out.split(/\r?\n/).filter(Boolean).map((entry) => entry.slice(entry.indexOf(" ") + 1));
}

/** `git@host:owner/name.git` and `https://user@host/owner/name` both become `host/owner/name`. */
export function normalizeRemote(url) {
  const scheme = /^[a-z+]+:\/\//i;
  // After a scheme, `host:22/` is a port. Without one, `host:22/` is an owner named 22.
  const separator = scheme.test(url.trim()) ? /^([^/:]+):\d+\// : /^([^/:]+):\/?/;
  return url
    .trim()
    .replace(scheme, "")
    .replace(/^[^/]*@/, "")
    .replace(separator, "$1/")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
}

/** A normalized remote that is safe to print: what still holds an `@` may hold a password. */
export const printableRemote = (url) => (normalizeRemote(url).includes("@") ? "(hidden)" : normalizeRemote(url));

/** Existing checkouts of the repository, the main one included. */
export function checkouts(dir) {
  return must(dir, ["worktree", "list", "--porcelain", "-z"])
    .split("\0\0")
    .map((record) => record.split("\0").filter(Boolean))
    .filter((fields) => fields.length > 0 && !fields.some((field) => field === "bare" || field.startsWith("prunable")))
    .map((fields) => path.resolve(fields[0].replace(/^worktree /, "")))
    .filter((checkout) => fs.existsSync(checkout))
    // For a submodule, git lists its internal folder as the main worktree.
    .filter((checkout) => samePath(toplevel(checkout) ?? "", checkout));
}

/** The subset of `paths` tracked by git in this checkout. */
export function tracked(dir, paths) {
  if (paths.length === 0) return new Set();
  return new Set(must(dir, ["--literal-pathspecs", "ls-files", "-z", "--", ...paths]).split("\0").filter(Boolean));
}

/** The last ignore pattern matching each path. `negated` ones (`!pattern`) make the path visible. */
export function ignoreMatches(dir, paths) {
  if (paths.length === 0) return [];
  const { code, out, err } = run(dir, ["check-ignore", "-v", "-z", "--stdin"], paths.join("\0") + "\0");
  if (code > 1) throw new UserError(`git check-ignore failed in ${dir}: ${err.trim()}`);
  const fields = out.split("\0");
  const found = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [file, , pattern, rel] = fields.slice(i, i + 4);
    found.push({ file, pattern, path: rel, negated: pattern.startsWith("!") });
  }
  return found;
}

export const hooksPath = (dir) => line(run(dir, ["config", "--get", "core.hooksPath"]).out);

export const head = (dir) => line(must(dir, ["rev-parse", "HEAD"]));

/** True with uncommitted, untracked, or git-ignored files in `paths`, system files aside. */
export const isDirty = (dir, paths) =>
  must(dir, ["status", "--porcelain", "--ignored", "-z", "--", ...paths])
    .split("\0")
    .some((entry) => entry && !SYSTEM_FILES.includes(path.posix.basename(entry.slice(3))));

export const hasCommit = (dir, commit) => run(dir, ["cat-file", "-e", `${commit}^{commit}`]).code === 0;

export const isAncestor = (dir, ancestor, commit) =>
  run(dir, ["merge-base", "--is-ancestor", ancestor, commit]).code === 0;

/** The remote-tracking ref of the main branch, or null. */
export function remoteMain(dir) {
  const symbolic = run(dir, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const names = [line(symbolic.out), "origin/main", "origin/master"].filter(Boolean);
  return names.find((name) => run(dir, ["rev-parse", "--verify", "--quiet", `refs/remotes/${name}`]).code === 0) ?? null;
}
