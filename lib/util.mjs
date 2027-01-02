import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** An error whose message is meant for the user, printed without a stack trace. */
export class UserError extends Error {}

export const isFileSystemError = (error) => typeof error.code === "string" && error.syscall !== undefined;

/** Files that operating systems drop in folders. */
export const SYSTEM_FILES = [".DS_Store", "Thumbs.db", "desktop.ini"];

export const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILE_SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

/** True for a forward-slash relative path that cannot climb out of its base. */
export const isSafeRelative = (rel) =>
  typeof rel === "string" && rel.split("/").every((segment) => FILE_SEGMENT.test(segment));

const isBinary = (buffer) => buffer.includes(0);

/** Text with LF line endings; binary content is returned untouched. */
export function normalize(buffer) {
  return isBinary(buffer) ? buffer : Buffer.from(buffer.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
}

export const hash = (buffer) => createHash("sha256").update(normalize(buffer)).digest("hex");

export function readOrNull(file) {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

export function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

export function readJson(file) {
  const raw = readOrNull(file);
  if (raw === null) return null;
  try {
    return JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new UserError(`${file} is not valid JSON: ${error.message}`);
  }
}

/** Resolves links in the part of the path that exists, and appends the rest. */
function realpathLoose(file) {
  const missing = [];
  let current = path.resolve(file);
  while (lstatOrNull(current) === null) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missing.unshift(path.basename(current));
    current = parent;
  }
  try {
    return { real: path.join(fs.realpathSync.native(current), ...missing), existing: current, missing };
  } catch {
    throw new UserError(`${current} is a broken link`);
  }
}

/** Throws unless `file` resolves, links and junctions included, to a place under `guard`. */
export function assertInside(guard, file) {
  const stat = lstatOrNull(file);
  if (stat?.isSymbolicLink()) throw new UserError(`${file} is a link`);
  if (stat?.isDirectory()) throw new UserError(`${file} is a directory`);
  const target = realpathLoose(file);
  if (target.missing.length > 0 && !fs.statSync(target.existing).isDirectory()) {
    throw new UserError(`${target.existing} is a file, a directory is needed`);
  }
  const relative = path.relative(realpathLoose(guard).real, target.real);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new UserError(`${file} leads outside ${guard}`);
  }
}

/**
 * The name of `others` that is, on this disk, the same file as `rel` spelled with another case.
 * Deleting one would delete the other.
 */
export function otherSpelling(base, rel, others) {
  const twin = [...others.keys()].find((other) => other !== rel && other.toLowerCase() === rel.toLowerCase());
  const [a, b] = [rel, twin].map((name) => (name ? lstatOrNull(path.join(base, name)) : null));
  return a !== null && b !== null && a.ino === b.ino && a.dev === b.dev ? twin : undefined;
}

/** A key that is equal for two paths to the same place. Unreachable paths are compared as written. */
export function pathKey(file) {
  let real = path.resolve(file);
  try {
    real = realpathLoose(file).real;
  } catch (error) {
    if (!(error instanceof UserError) && !isFileSystemError(error)) throw error;
  }
  return process.platform === "win32" ? real.toLowerCase() : real;
}

/** True when a link on the way makes `rel` a file with another name inside or outside `base`. */
export const isLinked = (base, rel) =>
  pathKey(path.join(base, rel)).toLowerCase() !== path.join(pathKey(base), rel).toLowerCase();

export const samePath = (a, b) => pathKey(a) === pathKey(b);
