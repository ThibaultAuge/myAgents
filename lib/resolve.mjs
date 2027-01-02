import { adapters } from "./adapters/index.mjs";

/**
 * Expands bundles and required items for one tool.
 * An item that does not support the tool is skipped when another of the target's `tools` takes it,
 * when it comes from a bundle with other items for the tool, or when its name is `lenient`.
 * Otherwise, and for a requirement, it is an error.
 */
function resolveList({ catalog, config, uses, lenient = [], tool, tools, scope, where }, report) {
  const found = new Set();
  const skipped = [];
  const visit = (id, parent, skippable) => {
    if (found.has(id)) return;
    const item = catalog.get(id);
    const from = parent ? ` (required by ${parent})` : "";
    if (!item) return report.errors.push(`${where}: unknown item ${id}${from}`);
    if (!item.targets.includes(tool)) {
      const isTakenElsewhere = !parent && tools.some((other) => item.targets.includes(other));
      if (skippable || isTakenElsewhere) return skipped.push(id);
      return report.errors.push(`${where}: ${id}${from} does not support ${tool}`);
    }
    if (scope === "project" && item.scope === "global") {
      return report.errors.push(`${where}: ${id}${from} can only be installed globally`);
    }
    found.add(id);
    for (const required of item.requires) visit(required, id, false);
  };
  const direct = new Set();
  const start = (use, skippable) => {
    if (!use.startsWith("bundle:")) {
      direct.add(use);
      return visit(use, null, skippable);
    }
    const bundle = config.bundles.get(use.slice("bundle:".length));
    if (!bundle) return report.errors.push(`${where}: unknown ${use}`);
    const suitsTool = bundle.some((id) => catalog.get(id)?.targets.includes(tool));
    for (const id of bundle) {
      direct.add(id);
      visit(id, null, skippable || suitsTool);
    }
  };
  for (const use of uses) start(use, false);
  for (const use of lenient) start(use, true);
  if (skipped.length > 0) report.infos.push(`skipped, no support for ${tool}: ${skipped.join(", ")}`);
  for (const id of found) if (!direct.has(id)) report.required.add(id);
  return found;
}

function render(catalog, ids, tool, scope) {
  return [...ids].flatMap((id) =>
    adapters[tool].render(catalog.get(id), scope).map((file) => ({ ...file, item: id, tool })),
  );
}

function byPath(files, errors) {
  const owners = new Map();
  for (const { path: rel, item } of files) {
    const key = rel.toLowerCase(); // Some file systems do not tell case apart.
    if (owners.has(key)) errors.push(`${owners.get(key)} and ${item} both deploy ${rel}`);
    owners.set(key, item);
  }
  return new Map(files.map((file) => [file.path, file]));
}

function absentOptions(catalog, ids, elsewhere = new Set()) {
  const options = [...ids].flatMap((id) => catalog.get(id).optional);
  return [...new Set(options)].filter((id) => !ids.has(id) && !elsewhere.has(id)).sort();
}

export function resolveGlobal(catalog, config) {
  const report = { errors: [], infos: [], required: new Set() };
  const files = [];
  const all = new Set();
  for (const tool of config.global?.tools ?? []) {
    const ids = resolveList(
      { catalog, config, uses: [], lenient: config.global.use, tool, tools: config.global.tools, scope: "global", where: "global" },
      report,
    );
    files.push(...render(catalog, ids, tool, "global"));
    for (const id of ids) all.add(id);
  }
  return { ...report, ids: all, absent: absentOptions(catalog, all), files: byPath(files, report.errors) };
}

/** Resolves a project into its `shared` and `local` files. An item in both is shared. */
export function resolveProject(catalog, config, project) {
  const report = { errors: [], infos: [], required: new Set() };
  const files = { shared: [], local: [] };
  const all = new Set();
  const where = `project ${project.name}`;
  for (const tool of project.tools) {
    const common = { catalog, config, tool, tools: project.tools, scope: "project", where };
    const shared = resolveList({ ...common, uses: project.shared }, report);
    const local = resolveList({ ...common, uses: project.local, lenient: config.everywhere }, report);
    for (const id of shared) local.delete(id);
    files.shared.push(...render(catalog, shared, tool, "project"));
    files.local.push(...render(catalog, local, tool, "project"));
    for (const id of [...shared, ...local]) all.add(id);
  }
  const globalIds = config.global ? resolveGlobal(catalog, config).ids : new Set();
  const elsewhere = new Set([...globalIds].filter((id) => catalog.get(id).scope === "global"));
  return {
    ...report,
    ids: all,
    absent: absentOptions(catalog, all, elsewhere),
    shared: byPath(files.shared, report.errors),
    local: byPath(files.local, report.errors),
  };
}
