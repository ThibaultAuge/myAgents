import { withRoot } from "./common.mjs";

/** Where each item type lands, relative to the home directory or to the project. */
const destination = {
  agent: (name) => `.claude/agents/${name}.md`,
  rule: (name) => `.claude/rules/${name}.md`,
  context: (name) => `.claude/context/${name}.md`,
  skill: (name, file) => `.claude/skills/${name}/${file}`,
  instructions: () => ".claude/CLAUDE.md",
  template: (name) => `.claude/${name}.md`,
};

const PROJECT_FILE = /^\.claude\/(agents|rules|context|skills)\//;

export default {
  /** Folder that holds the files, from the home folder or from the project. */
  roots: { global: ".claude", project: ".claude" },

  /** True when `render` can produce this path. Registries naming anything else are refused. */
  owns: (rel, scope) => PROJECT_FILE.test(rel) || (scope === "global" && rel === ".claude/CLAUDE.md"),

  problems: () => [],

  /** Turns one item into the files to deploy. `scope` is "global" or "project". */
  render(item, scope) {
    const root = scope === "global" ? "~/.claude" : ".claude";
    return item.files.map(({ name, content }) => ({
      path: destination[item.type](item.name, name),
      content: withRoot(content, root),
      // A template becomes the user's own file: created once, then never touched again.
      once: item.type === "template",
    }));
  },
};
