import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isOnlyBlocks, setBlock } from "../lib/blocks.mjs";
import { frontmatter } from "../lib/adapters/common.mjs";
import { normalizeRemote } from "../lib/git.mjs";
import { UserError, hash, isSafeRelative } from "../lib/util.mjs";

const block = (source, ...lines) => `# >>> loadout:${source}\n${lines.join("\n")}\n# <<< loadout:${source}\n`;
const set = (text, source, lines) =>
  setBlock(text === null ? null : Buffer.from(text, "latin1"), source, lines, "exclude").toString("latin1");

describe("managed blocks", () => {
  /** Verifies that a block is created in a missing file */
  test("creates the block when there is no file", () => {
    assert.equal(set(null, "private", ["/a", "/b"]), block("private", "/a", "/b"));
  });

  /** Verifies that a block is added after existing text, with or without a final newline */
  test("appends the block after the existing text", () => {
    const expected = `*.log\n${block("private", "/a")}`;
    assert.equal(set("*.log\n", "private", ["/a"]), expected);
    assert.equal(set("*.log", "private", ["/a"]), expected);
  });

  /** Verifies that replacing a block keeps every byte around it, CRLF and accents included */
  test("replaces the block in place and keeps the rest", () => {
    const before = `caf\xe9\r\n${block("private", "/old")}after\r\n`;
    assert.equal(set(before, "private", ["/new"]), `caf\xe9\r\n${block("private", "/new")}after\r\n`);
  });

  /** Verifies that adding then removing a block gives the original text back */
  test("removes the block when there are no lines", () => {
    assert.equal(set(set("*.log\n", "private", ["/a"]), "private", []), "*.log\n");
  });

  /** Verifies that removing an absent block changes nothing */
  test("leaves a file without block unchanged", () => {
    assert.equal(set("*.log", "private", []), "*.log");
  });

  /** Verifies that setting the same lines twice gives the same text */
  test("is idempotent", () => {
    const once = set("*.log\n", "private", ["/a"]);
    assert.equal(set(once, "private", ["/a"]), once);
  });

  /** Verifies that one source never changes the block of another */
  test("leaves the block of another source alone", () => {
    const work = block("work", "/w");
    assert.equal(set(work, "private", ["/p"]), work + block("private", "/p"));
    assert.equal(set(work + block("private", "/p"), "private", []), work);
  });

  /** Verifies that a block whose markers are wrong is refused rather than guessed */
  test("refuses damaged markers", () => {
    const start = "# >>> loadout:private\n";
    const end = "# <<< loadout:private\n";
    for (const text of [`${start}/a\n`, `/a\n${end}`, `${end}/a\n${start}`, `${start}${end}${start}${end}`]) {
      assert.throws(() => set(text, "private", ["/b"]), UserError, JSON.stringify(text));
    }
  });

  /** Verifies that a file made only of blocks is told apart from one with other text */
  test("detects a file that holds nothing but blocks", () => {
    const blocks = block("private", "/p") + block("work", "/w");
    assert.equal(isOnlyBlocks(Buffer.from(blocks)), true);
    assert.equal(isOnlyBlocks(Buffer.from(blocks.replaceAll("\n", "\r\n"))), true);
    assert.equal(isOnlyBlocks(Buffer.from(`.env\n${blocks}`)), false);
  });
});

describe("normalizeRemote", () => {
  /** Verifies that every way to write one remote address gives the same name */
  test("gives one name to every form of an address", () => {
    const forms = [
      "github.com/owner/name",
      "https://github.com/owner/name",
      "https://github.com/Owner/Name.git",
      "https://github.com/owner/name.git/",
      "https://user@github.com/owner/name.git",
      "https://user:token@github.com/owner/name.git",
      "git@github.com:owner/name.git",
      "ssh://git@github.com/owner/name.git",
      "ssh://git@github.com:22/owner/name.git",
      " https://github.com/owner/name\n",
    ];
    for (const form of forms) assert.equal(normalizeRemote(form), "github.com/owner/name", form);
  });

  /** Verifies that digits are a port after a scheme, and an owner in the short SSH form */
  test("tells a port from a numeric owner", () => {
    assert.equal(normalizeRemote("git@github.com:123/name.git"), "github.com/123/name");
    assert.equal(normalizeRemote("ssh://git@github.com:22/owner/name.git"), "github.com/owner/name");
  });

  /** Verifies that another host, owner, or name gives another result */
  test("keeps different repositories apart", () => {
    for (const other of ["gitlab.com/owner/name", "github.com/other/name", "github.com/owner/name2"]) {
      assert.notEqual(normalizeRemote(`https://${other}.git`), "github.com/owner/name");
    }
  });
});

describe("frontmatter", () => {
  /** Verifies that top-level pairs are read, with quotes removed and colons kept */
  test("reads the top-level pairs", () => {
    const text = '---\nname: alpha\ndescription: "Does: this"\ntools: Read, Grep\n---\nbody: no\n';
    assert.deepEqual(frontmatter(text), { name: "alpha", description: "Does: this", tools: "Read, Grep" });
  });

  /** Verifies that a text without a complete frontmatter at its start gives null */
  test("returns null without a frontmatter", () => {
    for (const text of ["", "# Title\n", "---\nname: alpha\n", "\n---\nname: alpha\n---\n"]) {
      assert.equal(frontmatter(text), null, JSON.stringify(text));
    }
  });
});

describe("paths and hashes", () => {
  /** Verifies that paths able to leave their base folder are rejected */
  test("isSafeRelative accepts only plain relative paths", () => {
    for (const good of ["a.md", ".claude/agents/a.md", "a..b/c"]) assert.equal(isSafeRelative(good), true, good);
    for (const bad of ["", "/a", "../a", "a/../b", "a/./b", "a//b", "a\\b", "C:/a", "a\0b", null]) {
      assert.equal(isSafeRelative(bad), false, String(bad));
    }
  });

  /** Verifies that line endings do not change a text hash but any other change does */
  test("hash ignores CRLF in text only", () => {
    assert.equal(hash(Buffer.from("a\r\nb\r\n")), hash(Buffer.from("a\nb\n")));
    assert.notEqual(hash(Buffer.from("a\nb\n")), hash(Buffer.from("a\nb")));
    assert.notEqual(hash(Buffer.from("\0\r\n")), hash(Buffer.from("\0\n")));
  });
});
