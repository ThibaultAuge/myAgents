import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The repository under test. Only ever read, to copy the code into a fixture. */
const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const FOLDERS = { agent: "agents", rule: "rules", skill: "skills", context: "context", template: "templates" };

/** Small catalog used by most end-to-end tests. Every item targets Claude unless it says otherwise. */
export const ITEMS = {
  "agent:alpha": {},
  "agent:beta": {},
  "agent:extra": {},
  "rule:base": { requires: ["agent:alpha"], optional: ["agent:extra"] },
  "skill:writer": {},
  "template:profile": { scope: "global" },
};

export const ALPHA = ".claude/agents/alpha.md";
export const BETA = ".claude/agents/beta.md";

// --- Files ---------------------------------------------------------------------------------------

export const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");
export const exists = (...parts) => fs.existsSync(path.join(...parts));

export function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export const writeJson = (file, value) => write(file, `${JSON.stringify(value, null, 2)}\n`);

/** Every file under `dir`, as sorted forward-slash relative paths. Links are not followed. */
export function filesUnder(dir, prefix = "") {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const rel = prefix + entry.name;
      return entry.isDirectory() ? filesUnder(path.join(dir, entry.name), `${rel}/`) : [rel];
    })
    .sort();
}

/** Path to content for the files under `dir`, without those starting with an excluded prefix. */
export const snapshot = (dir, excluded = []) =>
  Object.fromEntries(
    filesUnder(dir)
      .filter((rel) => !excluded.some((prefix) => rel.startsWith(prefix)))
      .map((rel) => [rel, fs.readFileSync(path.join(dir, rel), "latin1")]),
  );

/** All that a sync may touch in a project: the working tree and three folders of `.git`. */
export const projectState = (project) => ({
  tree: snapshot(project, [".git/"]),
  info: snapshot(path.join(project, ".git", "info")),
  hooks: snapshot(path.join(project, ".git", "hooks")),
  loadout: snapshot(path.join(project, ".git", "loadout")),
});

/** All that a sync may touch in the home folder, apart from the backups, which only pile up. */
export const homeState = (home) => snapshot(home, [".loadout/backups/"]);

function removeTree(dir) {
  const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
  try {
    fs.rmSync(dir, options);
  } catch {
    // Git makes its objects read-only, which can stop a deletion on Windows.
    for (const rel of filesUnder(dir)) {
      const file = path.join(dir, rel);
      if (fs.lstatSync(file).isFile()) fs.chmodSync(file, 0o666);
    }
    fs.rmSync(dir, options);
  }
}

/** A throwaway folder, removed when the test ends. */
export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "loadout-test-"));
  t.after(() => removeTree(dir));
  return dir;
}

// --- Items ---------------------------------------------------------------------------------------

/** Text of an item, with a valid frontmatter for the types that need one. */
export function itemText(id, body = "Version 1") {
  const [type, name] = id.split(":");
  const head = type === "agent" || type === "skill" ? `---\nname: ${name}\ndescription: Fixture item\n---\n` : "";
  return `${head}${body}\n`;
}

export function writeItem(root, id, body) {
  const [type, name] = id.split(":");
  write(path.join(root, "items", FOLDERS[type], type === "skill" ? `${name}/SKILL.md` : `${name}.md`), itemText(id, body));
}

export function writeCatalog(root, items) {
  const entries = Object.entries(items).map(([id, entry]) => [id, { targets: ["claude"], ...entry }]);
  writeJson(path.join(root, "items", "catalog.json"), { version: 1, items: Object.fromEntries(entries) });
}

/** Copies the real items into a fixture. */
export const copyRealItems = (root) =>
  fs.cpSync(path.join(REPOSITORY, "items"), path.join(root, "items"), { recursive: true });

export const realConfig = () => JSON.parse(read(REPOSITORY, "loadout.config.json"));
export const realExample = () => JSON.parse(read(REPOSITORY, "loadout.local.example.json"));

// --- End-to-end fixtures -------------------------------------------------------------------------

const ORIGIN = (url) => `[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;

/** A temporary folder with a fake home and a git that ignores this machine's configuration. */
export function createSpace(t) {
  const dir = tempDir(t);
  const home = path.join(dir, "home");
  const gitConfig = path.join(home, ".gitconfig");
  write(
    gitConfig,
    "[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n" +
      "[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n[gc]\n\tauto = 0\n",
  );
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (/^(GIT_.*|HOME|USERPROFILE)$/i.test(name)) delete env[name];
  Object.assign(env, { HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: "1" });

  const git = (cwd, ...args) => {
    const result = spawnSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.error ?? result.stderr}`);
    return result.stdout.trimEnd();
  };

  return {
    dir,
    home,
    env,
    git,
    /** Everything git reports as changed or untracked, one line per file. */
    gitStatus: (cwd) => git(cwd, "status", "--porcelain", "--untracked-files=all").split(/\r?\n/).filter(Boolean),
    /** Creates a repository. `files` are committed; without any, the repository has no commit. */
    project(name, files = {}) {
      const project = path.join(dir, "projects", name);
      fs.mkdirSync(project, { recursive: true });
      git(project, "init", "-q");
      fs.appendFileSync(path.join(project, ".git", "config"), ORIGIN(`https://github.com/acme/${name}.git`));
      if (Object.keys(files).length > 0) {
        for (const [rel, content] of Object.entries(files)) write(path.join(project, rel), content);
        git(project, "add", "-A");
        git(project, "commit", "-q", "-m", "Initial commit");
      }
      return project;
    },
  };
}

/** A project declared in `loadout.local.json` only. */
export const declare = (dir, selection) => ({
  path: dir,
  repo: `github.com/acme/${path.basename(dir)}`,
  tools: ["claude"],
  ...selection,
});

/** A loadout repository with its own copy of the code, so that the CLI takes it as its root. */
export function createLoadout(space, { source = "private", items = ITEMS, config = {}, local = {} } = {}) {
  const root = path.join(space.dir, `loadout-${source}`);
  for (const name of ["bin", "lib", "package.json"]) {
    fs.cpSync(path.join(REPOSITORY, name), path.join(root, name), { recursive: true });
  }
  if (items === "real") {
    copyRealItems(root);
  } else {
    for (const id of Object.keys(items)) writeItem(root, id);
    writeCatalog(root, items);
  }
  writeJson(path.join(root, "loadout.config.json"), { source, bundles: {}, projects: {}, ...config });
  write(path.join(root, ".gitignore"), "loadout.local.json\n");

  const loadout = {
    root,
    setLocal: (value) => writeJson(path.join(root, "loadout.local.json"), value),
    /** Runs the CLI. An expected failure never shows a stack trace. */
    run(...args) {
      const result = spawnSync(process.execPath, [path.join(root, "bin", "loadout.mjs"), ...args], {
        cwd: space.dir,
        env: space.env,
        encoding: "utf8",
        windowsHide: true,
      });
      assert.doesNotMatch(result.stderr, /^\s+at .+:\d+/m, `loadout ${args.join(" ")} crashed`);
      return { code: result.status, out: result.stdout + result.stderr };
    },
    /** Runs the CLI, requires success, and returns the output. */
    ok(...args) {
      const { code, out } = loadout.run(...args);
      assert.equal(code, 0, `loadout ${args.join(" ")} failed:\n${out}`);
      return out;
    },
    commit() {
      space.git(root, "add", "-A");
      space.git(root, "commit", "-q", "-m", "Change");
    },
    push: () => space.git(root, "push", "-q", "origin", "HEAD:main"),
    /** Puts the current state on the main branch of a bare origin, as shared items require. */
    publish() {
      const origin = path.join(space.dir, `origin-${source}.git`);
      space.git(space.dir, "init", "-q", "--bare", origin);
      space.git(root, "init", "-q");
      fs.appendFileSync(path.join(root, ".git", "config"), ORIGIN(origin.replaceAll("\\", "/")));
      loadout.commit();
      loadout.push();
      return loadout;
    },
  };
  loadout.setLocal(local);
  return loadout;
}

// --- Output and backups --------------------------------------------------------------------------

/** The lines printed for one target. */
export function section(out, name) {
  const lines = out.split(/\r?\n/);
  const from = lines.findIndex((line) => line.startsWith(`${name}: `));
  assert.notEqual(from, -1, `nothing printed for ${name}:\n${out}`);
  const length = lines.slice(from + 1).findIndex((line) => !line.startsWith("  "));
  return lines.slice(from, length === -1 ? undefined : from + 1 + length).join("\n");
}

/** Name of the backup announced by a run. */
export function backupOf(out) {
  const match = /loadout restore (\S+)/.exec(out);
  assert.ok(match, `no backup announced:\n${out}`);
  return match[1];
}

export const backupsIn = (home) => {
  const dir = path.join(home, ".loadout", "backups");
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

/** True when one of the files saved in the backup has exactly this content. */
export const backupHolds = (home, name, content) =>
  Object.values(snapshot(path.join(home, ".loadout", "backups", name))).includes(content);
