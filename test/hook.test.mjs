import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { ALPHA, BETA, createLoadout, createSpace, declare, exists, read } from "./helpers.mjs";

const HOOK = ".git/hooks/post-checkout";

/** The hook as released. Projects out there hold this exact text. */
const RELEASED_HOOK = `#!/bin/sh
# Installed by loadout: copies local-only files into a new worktree. Managed file, do not edit.
case "$1" in *[!0]*) exit 0 ;; esac
common=$(git rev-parse --git-common-dir) || exit 0
[ "$(git rev-parse --git-dir)" = "$common" ] && exit 0
for list in "$common"/loadout/*.files; do
  [ -f "$list" ] || continue
  from="\${list%.files}.snapshot"
  while IFS= read -r file; do
    if [ -e "$file" ] || [ ! -f "$from/$file" ]; then continue; fi
    # A branch may hold links: never write through one.
    step=$file
    while [ "$step" != . ] && [ ! -L "$step" ]; do step=$(dirname "$step"); done
    [ "$step" = . ] || continue
    # Nor copy what this branch's .gitignore would show to git.
    git check-ignore -q -- "$file" || continue
    mkdir -p "$(dirname "$file")" && cp "$from/$file" "$file"
  done < "$list"
done
exit 0
`;

/** A project that commits its .worktreeinclude, served by the given sources. */
function setup(t, selections) {
  const space = createSpace(t);
  const app = space.project("app", { ".worktreeinclude": ".env\n" });
  const loadouts = Object.entries(selections).map(([source, local]) =>
    createLoadout(space, { source, local: { projects: { app: declare(app, { local }) } } }),
  );
  return { space, app, loadouts };
}

/** Verifies that the installed hook is the released one, so that upgrades stay possible */
test("the hook text is pinned", (t) => {
  const { app, loadouts: [loadout] } = setup(t, { private: ["agent:alpha"] });
  loadout.ok("sync");
  assert.equal(
    read(app, HOOK),
    RELEASED_HOOK,
    "The hook changed. Add the hash of the OLD text to KNOWN_HOOKS in lib/plan.mjs, or loadout will take the hooks " +
      "it already installed for the user's own. Then update RELEASED_HOOK in this test.",
  );
});

/** Verifies that the shared hook lives as long as one source needs it */
test("two sources share the hook until the last one leaves", (t) => {
  const { space, app, loadouts: [mine, work] } = setup(t, { private: ["agent:alpha"], work: ["agent:beta"] });
  mine.ok("sync");
  work.ok("sync");

  mine.ok("remove", "app");
  assert.ok(exists(app, HOOK), "the other source still needs it");
  const feature = path.join(space.dir, "feature");
  space.git(app, "worktree", "add", "-q", feature, "-b", "feature");
  assert.ok(exists(feature, BETA));
  assert.equal(exists(feature, ALPHA), false);

  work.ok("remove", "app");
  assert.equal(exists(app, HOOK), false);
});
