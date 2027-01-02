/** Top-level `key: value` pairs of a Markdown frontmatter, or null without one. */
export function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!match) return null;
  const pairs = match[1].split("\n").map((row) => /^([A-Za-z][\w-]*):\s*(.*)$/.exec(row)).filter(Boolean);
  return Object.fromEntries(pairs.map(([, key, value]) => [key, value.replace(/^(["'])(.*)\1$/, "$2")]));
}

/** Writes the deployed root in place of `{{root}}`. Binary files are left alone. */
export const withRoot = (content, root) =>
  content.includes(0) ? content : Buffer.from(content.toString("utf8").replaceAll("{{root}}", root));

/** An agent as one tool needs it: its own frontmatter, then the catalog's overrides for the tool. */
function readAgent(item, tool) {
  const text = item.files[0].content.toString("utf8");
  const meta = frontmatter(text) ?? {};
  const own = item.overrides?.[tool] ?? {};
  return {
    // Read apart from `frontmatter`, which skips the keys that it cannot parse.
    keys: (/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "").split("\n").filter((row) => /^[^\s#-]/.test(row)).map((row) => row.split(":")[0].trim()),
    description: own.description ?? meta.description ?? "",
    // "inherit", or a model without an equivalent: the tool keeps the model of the session.
    model: own.model ?? item.models?.[meta.model]?.[tool],
    tools: (meta.tools ?? "").split(",").map((name) => name.trim()).filter(Boolean),
    body: text.replace(/^---\n[\s\S]*?\n---\n*/, ""),
  };
}

/** The agent settings that are translated, or that only concern display. */
const AGENT_KEYS = ["name", "description", "model", "tools", "color"];

/**
 * Builds the adapter of a tool that has agents, skills, and context files, but reads its agents
 * in another format than Claude Code. `tools` maps Claude tool names to those of this tool.
 */
export function portableAdapter({ tool, roots, extension, tools, renderAgent, agentProblems = () => [] }) {
  const destination = {
    agent: (name) => `agents/${name}.${extension}`,
    context: (name) => `context/${name}.md`,
    skill: (name, file) => `skills/${name}/${file}`,
  };
  const FILE = /^(agents|context|skills)\//;

  return {
    roots,

    owns: (rel, scope) => rel.startsWith(`${roots[scope]}/`) && FILE.test(rel.slice(roots[scope].length + 1)),

    /** What prevents an item from working in this tool. */
    problems(item) {
      if (!Object.hasOwn(destination, item.type)) return [`${item.type} items are not supported`];
      if (item.type !== "agent") return [];
      const agent = readAgent(item, tool);
      const unknown = agent.tools.filter((name) => !Object.hasOwn(tools, name));
      // Without a list, Claude Code grants everything. That must be a choice, not an omission.
      if (agent.tools.length === 0) unknown.push("(no tools listed)");
      // A setting left out without a word could be one that restricts the agent.
      const ignored = agent.keys.filter((key) => !AGENT_KEYS.includes(key));
      return [
        ...unknown.map((name) => `no equivalent for the tool ${name}`),
        ...ignored.map((key) => `no equivalent for the setting ${key}`),
        ...agentProblems(agent),
      ];
    },

    render(item, scope) {
      const root = scope === "global" ? `~/${roots.global}` : roots.project;
      return item.files.map(({ name, content }) => {
        const portable = item.type === "agent" ? Buffer.from(renderAgent(readAgent(item, tool))) : withoutGrants(item, name, content);
        return { path: `${roots[scope]}/${destination[item.type](item.name, name)}`, content: withRoot(portable, root), once: false };
      });
    },
  };
}

/** `allowed-tools` holds Claude Code patterns, which another tool could read differently. */
function withoutGrants(item, name, content) {
  if (item.type !== "skill" || name !== "SKILL.md") return content;
  return Buffer.from(content.toString("utf8").replace(/^---\n[\s\S]*?\n---\n/, (head) => head.replace(/^allowed-tools:.*\n(?:(?!---\n)[ \t-].*\n)*/m, "")));
}
