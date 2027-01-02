import path from "node:path";
import { TOOLS, adapters } from "./adapters/index.mjs";
import { NAME, UserError, readJson, samePath } from "./util.mjs";

export const CONFIG = "loadout.config.json";
export const LOCAL_CONFIG = "loadout.local.json";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ABSOLUTE = /^([A-Za-z]:[\\/]|[\\/~])/;

function absoluteStrings(value, found = []) {
  if (typeof value === "string" && ABSOLUTE.test(value)) found.push(value);
  else if (value && typeof value === "object") for (const child of Object.values(value)) absoluteStrings(child, found);
  return found;
}

/** Reads both configuration files into one view. Problems are appended to `errors`. */
export function loadConfig(root, errors) {
  const shared = readJson(path.join(root, CONFIG));
  if (!isObject(shared)) throw new UserError(`${CONFIG} is missing or is not an object`);
  const local = readJson(path.join(root, LOCAL_CONFIG)) ?? {};
  if (!isObject(local)) throw new UserError(`${LOCAL_CONFIG} is not an object`);

  const keys = (value, allowed, where) => {
    if (value === undefined) return {};
    if (!isObject(value)) {
      errors.push(`${where}: expected an object`);
      return {};
    }
    for (const key of Object.keys(value)) if (!allowed.includes(key)) errors.push(`${where}: unknown key "${key}"`);
    return value;
  };
  const names = (value, where) => {
    for (const name of Object.keys(value)) if (!NAME.test(name)) errors.push(`${where}: invalid name "${name}"`);
    return Object.entries(value).filter(([name]) => NAME.test(name));
  };
  const strings = (value, where) => {
    if (value === undefined) return [];
    if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) return value;
    errors.push(`${where}: expected a list of strings`);
    return [];
  };
  const tools = (value, where) => {
    const list = strings(value, where);
    if (list.length === 0) errors.push(`${where}: list at least one tool`);
    return list.filter((tool) => {
      if (Object.hasOwn(adapters, tool)) return true;
      errors.push(`${where}: ${TOOLS.includes(tool) ? `"${tool}" is not supported yet` : `unknown tool "${tool}"`}`);
      return false;
    });
  };
  const anyObject = (value, where) => {
    if (value === undefined || isObject(value)) return value ?? {};
    errors.push(`${where}: expected an object`);
    return {};
  };

  keys(shared, ["source", "bundles", "projects"], CONFIG);
  keys(local, ["global", "everywhere", "projects"], LOCAL_CONFIG);
  if (typeof shared.source !== "string" || !NAME.test(shared.source)) throw new UserError(`${CONFIG}: invalid "source"`);
  for (const found of absoluteStrings(shared)) {
    errors.push(`${CONFIG}: "${found}" is a path on one machine, put it in ${LOCAL_CONFIG}`);
  }

  const bundles = new Map(
    names(anyObject(shared.bundles, `${CONFIG} bundles`), `${CONFIG} bundles`).map(([name, list]) => [
      name,
      strings(list, `${CONFIG} bundles.${name}`),
    ]),
  );

  const projects = new Map();
  for (const [name, value] of names(anyObject(shared.projects, `${CONFIG} projects`), `${CONFIG} projects`)) {
    const where = `${CONFIG} projects.${name}`;
    const project = keys(value, ["repo", "tools", "shared", "local"], where);
    if (typeof project.repo !== "string") errors.push(`${where}: "repo" is required`);
    projects.set(name, {
      name,
      repo: project.repo,
      tools: tools(project.tools, `${where}.tools`),
      shared: strings(project.shared, `${where}.shared`),
      local: strings(project.local, `${where}.local`),
    });
  }
  for (const [name, value] of names(anyObject(local.projects, `${LOCAL_CONFIG} projects`), `${LOCAL_CONFIG} projects`)) {
    const where = `${LOCAL_CONFIG} projects.${name}`;
    const declared = projects.get(name);
    const project = keys(value, declared ? ["path", "local"] : ["path", "repo", "tools", "shared", "local"], where);
    if (project.repo !== undefined && typeof project.repo !== "string") errors.push(`${where}: "repo" must be a string`);
    if (project.path !== undefined && (typeof project.path !== "string" || !path.isAbsolute(project.path))) {
      errors.push(`${where}: "path" must be an absolute path`);
      continue;
    }
    const extra = strings(project.local, `${where}.local`);
    projects.set(name, {
      ...(declared ?? {
        name,
        repo: project.repo,
        tools: tools(project.tools, `${where}.tools`),
        shared: strings(project.shared, `${where}.shared`),
        local: [],
      }),
      path: project.path,
    });
    projects.get(name).local = [...projects.get(name).local, ...extra];
  }
  for (const { name, repo } of projects.values()) {
    // `git@host:owner/name` is fine, any other user part may be a token.
    if (typeof repo !== "string" || !repo.replace(/^(ssh:\/\/)?git@/i, "").includes("@")) continue;
    errors.push(`projects.${name}: "repo" must not hold credentials, write it as host/owner/name`);
  }
  const placed = [...projects.values()].filter((project) => project.path);
  placed.forEach((project, index) => {
    const twin = placed.slice(0, index).find((other) => samePath(other.path, project.path));
    if (twin) errors.push(`projects ${twin.name} and ${project.name} have the same path`);
  });

  const global = local.global === undefined ? null : keys(local.global, ["tools", "use"], `${LOCAL_CONFIG} global`);
  return {
    source: shared.source,
    bundles,
    projects,
    global: global && {
      tools: tools(global.tools, `${LOCAL_CONFIG} global.tools`),
      use: strings(global.use, `${LOCAL_CONFIG} global.use`),
    },
    everywhere: strings(local.everywhere, `${LOCAL_CONFIG} everywhere`),
  };
}
