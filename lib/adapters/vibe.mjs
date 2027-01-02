import { portableAdapter } from "./common.mjs";

/**
 * Claude tool to Vibe tools. Vibe has no search tool: it searches through its shell, which a
 * read-only agent must not get, so such an agent lists folders and reads files instead.
 * Its subagents never get the web tools, so an agent that needs them cannot target Vibe.
 */
const TOOLS = {
  Read: ["read_file"],
  Glob: [],
  Grep: [],
  Write: ["write_file"],
  Edit: ["edit"],
  Bash: ["bash"],
};

/** Added for an agent whose search tools have no equivalent, so that it does not report a missed file as absent. */
const NO_SEARCH = `
## Searching in this tool

You have no file search tool. Explore by reading folders and files, starting from the paths your
caller gave you. Never conclude that something is absent without saying that your search was
partial and which folders you read.
`;

/** Vibe shows the model this much of a description, and refuses longer instructions. */
const MAX_DESCRIPTION = 200;
const MAX_INSTRUCTIONS = 65_536;

/** JSON escapes what TOML needs escaped, except the DEL character. */
const quoted = (value) => JSON.stringify(value).replaceAll("\u007f", "\\u007f");

/** A literal TOML string keeps the text readable; a text it cannot hold is escaped instead. */
const toml = (text) => (/'''|'$|[\u0000-\u0008\u000b-\u001f\u007f]/.test(text) ? quoted(text) : `'''\n${text}'''`);

const lacksSearch = (tools) => (tools.includes("Glob") || tools.includes("Grep")) && !tools.includes("Bash");
const instructions = (tools, body) => (lacksSearch(tools) ? `${body.trimEnd()}\n${NO_SEARCH}` : body);

export default portableAdapter({
  tool: "vibe",
  roots: { global: ".vibe", project: ".vibe" },
  extension: "toml",
  tools: TOOLS,

  agentProblems: ({ description, tools, body }) => [
    // Vibe could read an empty list as "every tool".
    ...(tools.every((name) => TOOLS[name]?.length === 0) ? ["none of its tools exists in Vibe"] : []),
    ...(description.length > MAX_DESCRIPTION
      ? [`description of ${description.length} characters, over ${MAX_DESCRIPTION}: give a shorter one in "overrides"`]
      : []),
    ...(instructions(tools, body).length > MAX_INSTRUCTIONS ? [`instructions over ${MAX_INSTRUCTIONS} characters`] : []),
  ],

  renderAgent: ({ description, model, tools, body }) =>
    [
      'agent_type = "subagent"',
      `description = ${quoted(description)}`,
      ...(model ? [`active_model = ${quoted(model)}`] : []),
      `enabled_tools = ${JSON.stringify([...new Set(tools.flatMap((name) => TOOLS[name]))])}`,
      `instructions = ${toml(instructions(tools, body))}`,
      "",
    ].join("\n"),
});
