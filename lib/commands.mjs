import fs from "node:fs";
import path from "node:path";
import { adapters } from "./adapters/index.mjs";
import { loadCatalog } from "./catalog.mjs";
import { LOCAL_CONFIG, loadConfig } from "./config.mjs";
import { locateProject, planGlobal, planProject, repositoryKey } from "./plan.mjs";
import { resolveGlobal, resolveProject } from "./resolve.mjs";
import { apply, listBackups, planRestore } from "./transaction.mjs";
import { UserError, isFileSystemError, readJson } from "./util.mjs";

const NOTHING = { shared: new Map(), local: new Map() };

/** Loads everything and refuses to go further on any problem. */
function load({ root }) {
  const errors = [];
  const catalog = loadCatalog(root, errors);
  const config = loadConfig(root, errors);
  const targets = new Map();
  if (errors.length === 0) {
    if (config.global) targets.set("global", resolveGlobal(catalog, config));
    for (const project of config.projects.values()) {
      targets.set(`project:${project.name}`, resolveProject(catalog, config, project));
    }
    for (const target of targets.values()) errors.push(...target.errors);
  }
  if (errors.length > 0) throw new UserError([...new Set(errors)].map((error) => `- ${error}`).join("\n"));
  return { catalog, config, targets };
}

/** The targets named on the command line: everything by default. */
function select({ config }, names, global) {
  for (const name of names) {
    if (config.projects.has(name)) continue;
    throw new UserError(`Unknown project: ${name}. To clean up a project you took out of the configuration, declare it again first`);
  }
  const everything = names.length === 0 && !global;
  return {
    global: global || everything,
    projects: [...config.projects.values()].filter(({ name }) => everything || names.includes(name)),
  };
}

/** Turns a failure on one target into a conflict, so the other targets go on. */
function attempt(name, makePlan) {
  try {
    return makePlan();
  } catch (error) {
    if (!(error instanceof UserError) && !isFileSystemError(error)) throw error;
    return { name, operations: [], changes: [], warnings: [], conflicts: [error.message] };
  }
}

/** Two projects in one repository would undo each other's work: they share its git folder. */
function twinGuard(config) {
  const keys = new Map();
  const keyOf = (project) => {
    if (!keys.has(project)) keys.set(project, project.path ? repositoryKey(project.path) : null);
    return keys.get(project);
  };
  return (project) => {
    const key = keyOf(project);
    const twin = key && [...config.projects.values()].find((other) => other !== project && keyOf(other) === key);
    if (twin) throw new UserError(`${twin.name} is in the same repository, declare only one of them`);
  };
}

function makePlans(context, loaded, selection, force) {
  const { config, targets } = loaded;
  const refuseTwins = twinGuard(config);
  const plans = [];
  if (selection.global) {
    if (config.global) {
      const { files } = targets.get("global");
      plans.push(attempt("global", () => planGlobal({ ...context, source: config.source, files, force })));
    } else {
      context.log(`global: nothing declared in ${LOCAL_CONFIG}, skipped`);
    }
  }
  for (const project of selection.projects) {
    if (!project.path) {
      context.log(`${project.name}: no path on this machine, skipped (loadout link ${project.name} <path>)`);
      continue;
    }
    const wanted = targets.get(`project:${project.name}`);
    plans.push(attempt(project.name, () => {
      refuseTwins(project);
      return planProject({ ...context, source: config.source, project, wanted, force });
    }));
  }
  return plans;
}

const LABELS = {
  created: "create",
  adopted: "adopt (already identical)",
  missing: "create again (was deleted)",
  updated: "update",
  removed: "remove",
};

function printPlan(log, plan, target) {
  const count = (state) => plan.changes.filter((change) => change.state === state).length;
  const moving = plan.changes.filter(({ state }) => state !== "unchanged");
  const summary = Object.keys(LABELS).filter(count).map((state) => `${count(state)} to ${LABELS[state]}`);
  log(`${plan.name}: ${[...summary, `${count("unchanged")} up to date`].join(", ")}`);
  for (const { state, path: rel } of moving) log(`  ${state.padEnd(8)} ${rel}`);
  for (const info of new Set(target?.infos)) log(`  info     ${info}`);
  if (target?.required.size > 0) log(`  info     added as requirements: ${[...target.required].sort().join(", ")}`);
  if (target?.absent.length > 0) log(`  info     optional, not selected: ${target.absent.join(", ")}`);
  for (const { file, label } of plan.operations) if (label) log(`  setup    ${file} (${label})`);
  for (const warning of plan.warnings) log(`  warning  ${warning}`);
  for (const conflict of plan.conflicts) log(`  CONFLICT ${conflict}`);
}

const targetOf = (targets, { name }) => targets.get(name === "global" ? "global" : `project:${name}`);

/** Applies the plans without conflict in one backed-up run. Returns the exit code. */
function execute(context, plans, { command, dryRun, force }) {
  const ready = plans.filter((plan) => plan.conflicts.length === 0);
  const blocked = plans.length - ready.length;
  if (dryRun) {
    context.log("Dry run: nothing was written.");
  } else {
    const backup = apply(ready.flatMap((plan) => plan.operations), { home: context.home, command });
    context.log(backup ? `Done. Undo with: loadout restore ${backup}` : "Nothing to change.");
  }
  if (blocked > 0) {
    context.log(`${blocked} target(s) left untouched because of conflicts.${force ? "" : " After review, --force overwrites modified or unknown files (a backup is kept)."}`);
  }
  return blocked > 0 ? 1 : 0;
}

export function check(context) {
  const { catalog, config } = load(context);
  context.log(`OK: ${catalog.size} items, ${config.bundles.size} bundles, ${config.projects.size} projects.`);
  return 0;
}

export function list(context) {
  const { catalog, targets } = load(context);
  for (const [id, item] of catalog) {
    const users = [...targets].filter(([, target]) => target.ids.has(id)).map(([name]) => name.replace("project:", ""));
    context.log(`${id.padEnd(34)} ${item.targets.join(",").padEnd(20)} ${users.join(", ") || "-"}`);
  }
  return 0;
}

export function status(context, { names, global }) {
  const loaded = load(context);
  for (const plan of makePlans(context, loaded, select(loaded, names, global), false)) {
    printPlan(context.log, plan, targetOf(loaded.targets, plan));
  }
  return 0;
}

export function sync(context, { names, global, dryRun, force }) {
  const loaded = load(context);
  const plans = makePlans(context, loaded, select(loaded, names, global), force);
  for (const plan of plans) printPlan(context.log, plan, targetOf(loaded.targets, plan));
  return execute(context, plans, { command: "sync", dryRun, force });
}

/** Removes what the registries know. The configuration is not needed to be valid item-wise. */
export function remove(context, { names, global, dryRun, force, tool }) {
  if (tool !== undefined && (!global || names.length > 0)) throw new UserError("--tool goes with --global, without a project");
  if (tool !== undefined && !Object.hasOwn(adapters, tool)) throw new UserError(`Unknown tool: ${tool}`);
  if (names.length === 0 && !global) throw new UserError("Name a project, or use --global");
  const errors = [];
  const config = loadConfig(context.root, errors);
  if (errors.length > 0) throw new UserError(errors.map((error) => `- ${error}`).join("\n"));
  const { projects } = select({ config }, names, global);
  const common = { ...context, source: config.source, force };
  const refuseTwins = twinGuard(config);
  const plans = global ? [attempt("global", () => planGlobal({ ...common, files: new Map(), tool }))] : [];
  for (const project of projects) {
    plans.push(attempt(project.name, () => {
      if (!project.path) throw new UserError(`no path on this machine, set it with: loadout link ${project.name} <path>`);
      refuseTwins(project);
      return planProject({ ...common, project, wanted: NOTHING, guardCommit: false });
    }));
  }
  for (const plan of plans) printPlan(context.log, plan);
  const code = execute(context, plans, { command: "remove", dryRun, force });
  if (!dryRun) context.log("The next sync deploys again whatever the configuration still selects.");
  return code;
}

export function restore(context, { names, dryRun, force }) {
  if (names.length !== 1) {
    const backups = listBackups(context.home);
    context.log(backups.length > 0 ? `Backups:\n${backups.join("\n")}` : "No backup yet.");
    return names.length === 0 ? 0 : 1;
  }
  const { operations, changed, gone, lostProjects } = planRestore(context.home, names[0]);
  for (const folder of gone) context.log(`  skipped ${folder}: this worktree no longer exists`);
  for (const folder of lostProjects) context.log(`  CONFLICT ${folder} no longer exists, its files were not restored`);
  const code = lostProjects.length > 0 ? 1 : 0;
  for (const { file, content } of operations) context.log(`  ${content === null ? "delete " : "restore"} ${file}`);
  if (changed.length > 0 && !force) {
    for (const file of changed) context.log(`  CONFLICT ${file}: changed since that run, undo later runs first`);
    context.log("Nothing was restored. After review, --force restores anyway (a backup is kept).");
    return 1;
  }
  if (dryRun) {
    context.log("Dry run: nothing was written.");
    return code;
  }
  const backup = apply(operations, { home: context.home, command: `restore ${names[0]}` });
  context.log(backup ? `Restored. Undo with: loadout restore ${backup}` : "Nothing to change.");
  return code;
}

/** Records where a project lives on this machine. */
export function link(context, { names }) {
  const [name, dir] = names;
  if (names.length !== 2) throw new UserError("Usage: loadout link <project> <path>");
  const errors = [];
  const config = loadConfig(context.root, errors);
  if (errors.length > 0) throw new UserError(errors.map((error) => `- ${error}`).join("\n"));
  const project = config.projects.get(name);
  if (!project) throw new UserError(`Unknown project: ${name}. Declare it in loadout.config.json or ${LOCAL_CONFIG} first`);
  const top = locateProject({ ...project, path: path.resolve(context.cwd, dir) }).replaceAll("\\", "/");
  const file = path.join(context.root, LOCAL_CONFIG);
  const local = readJson(file) ?? {};
  local.projects ??= {};
  local.projects[name] = { ...local.projects[name], path: top };
  fs.writeFileSync(file, `${JSON.stringify(local, null, 2)}\n`);
  context.log(`${name}: ${top}`);
  return 0;
}
