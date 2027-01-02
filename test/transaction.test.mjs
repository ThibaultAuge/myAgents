import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { apply, planRestore } from "../lib/transaction.mjs";
import { UserError } from "../lib/util.mjs";
import { backupsIn, filesUnder, snapshot, tempDir, write } from "./helpers.mjs";

/** A fake home and a target folder that holds three files. */
function setup(t) {
  const dir = tempDir(t);
  const home = path.join(dir, "home");
  const guard = path.join(dir, "target");
  for (const name of ["first", "second", "third"]) write(path.join(guard, `${name}.md`), `Old ${name}\r\n`);
  const operation = (rel, content, rest) => ({
    file: path.join(guard, rel),
    guard,
    content: content === null ? null : Buffer.from(content),
    ...rest,
  });
  return { home, guard, operation, run: (operations) => apply(operations, { home, command: "test" }) };
}

/** Verifies that a run stopped halfway leaves no temporary file and can be undone exactly */
test("a failure in the middle of a run can be restored", (t) => {
  const { home, guard, operation, run } = setup(t);
  const before = snapshot(guard);
  const operations = [
    operation("first.md", "New first\n"),
    operation("new/folder/file.md", "Created\n"),
    operation("second.md", null),
    // No system accepts this mode: the write fails once its temporary file exists.
    operation("third.md", "New third\n", { mode: "not a mode" }),
    operation("never.md", "Not reached\n"),
  ];

  let message;
  assert.throws(() => run(operations), (error) => {
    message = error.message;
    return error instanceof UserError;
  });

  assert.match(message, /^Stopped halfway: /);
  assert.deepEqual(filesUnder(guard), ["first.md", "new/folder/file.md", "third.md"], "stopped at the third file");
  const [backup] = backupsIn(home);
  assert.ok(message.endsWith(`loadout restore ${backup}`), message);

  const restore = planRestore(home, backup);
  assert.deepEqual(restore.changed, [], "files written or not by the run are not edits of the user");
  run(restore.operations);
  assert.deepEqual(snapshot(guard), before);
  assert.equal(fs.existsSync(path.join(guard, "new")), false);
});

/** Verifies that a file edited, created, or deleted since the plan stops the run before any write */
test("nothing is written when a file changed since the plan", (t) => {
  const { home, guard, operation, run } = setup(t);
  const before = snapshot(guard);
  const outdated = [
    operation("second.md", "New\n", { expected: Buffer.from("Content read by the plan\n") }),
    operation("second.md", "New\n", { expected: null }),
    operation("absent.md", "New\n", { expected: Buffer.from("Content read by the plan\n") }),
  ];
  for (const late of outdated) {
    assert.throws(() => run([operation("first.md", "New first\n"), late]), {
      constructor: UserError,
      message: /changed in the meantime, nothing was written/,
    });
    assert.deepEqual(snapshot(guard), before);
  }
  assert.deepEqual(backupsIn(home), []);
});
