import { portableAdapter } from "./common.mjs";

const rule = (action, resource, effect) => `  - { action: ${action}, resource: "${resource}", effect: ${effect} }`;

/**
 * Git's files and the tools' own settings could run code or grant permissions later, without the
 * shell's confirmation. Other files can too, such as a package.json script: this is not a sandbox.
 * In a pattern, `*` also matches slashes. The last matching rule wins, so the denials come last.
 * OpenCode matches the full path too: a pattern for nested `.claude` folders would ask for every
 * file of a project placed in `.claude/worktrees/`, so only the folders at the root ask. For the
 * same reason, every file asks in a project whose own path holds a `~`.
 */
const PROTECTED = [
  // On Windows, GIT~1 and .git::$INDEX_ALLOCATION are other names of .git.
  ...["*~*", "*:$*", "opencode.json*", ".opencode/*", ".claude/*", ".vibe/*"].map((path) => rule("edit", path, "ask")),
  ...[".git", ".git/*", "*/.git", "*/.git/*"].map((path) => rule("edit", path, "deny")),
];
const EDIT = [rule("edit", "*", "allow"), ...PROTECTED];

/**
 * Claude tool to OpenCode permission rules. Shell commands and web pages ask, as in Claude Code:
 * some agents read untrusted content. Opening a .env file asks too, as OpenCode does by default,
 * but a search can still show its lines: OpenCode has no rule on the files that grep reads.
 */
const TOOLS = {
  Read: [
    rule("read", "*", "allow"),
    rule("read", "*.env", "ask"),
    rule("read", "*.env.*", "ask"),
    rule("read", "*.env.example", "allow"),
  ],
  Glob: [rule("glob", "*", "allow")],
  Grep: [rule("grep", "*", "allow")],
  Write: EDIT,
  Edit: EDIT,
  Bash: [rule("shell", "*", "ask")],
  WebSearch: [rule("websearch", "*", "allow")],
  // Pages are fetched from the sandboxed `execute` tool, whose other tools follow these same rules.
  WebFetch: [rule("webfetch", "*", "ask"), rule("execute", "*", "allow")],
};

export default portableAdapter({
  tool: "opencode",
  roots: { global: ".config/opencode", project: ".opencode" },
  extension: "md",
  tools: TOOLS,

  // The last matching rule wins: everything is denied, then the agent's tools are allowed.
  renderAgent: ({ description, model, tools, body }) =>
    [
      "---",
      `description: ${JSON.stringify(description)}`,
      "mode: subagent",
      ...(model ? [`model: ${JSON.stringify(model)}`] : []),
      "permissions:",
      rule('"*"', "*", "deny"),
      ...new Set(tools.flatMap((name) => TOOLS[name])),
      "---",
      body,
    ].join("\n"),
});
