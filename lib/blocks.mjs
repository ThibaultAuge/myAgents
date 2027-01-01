import { UserError } from "./util.mjs";

// Files are handled as latin1 so that every byte outside the block is kept as it is.
const start = (source) => `# >>> loadout:${source}`;
const end = (source) => `# <<< loadout:${source}`;
const ANY_BLOCK = /^# >>> loadout:([a-z0-9-]+)\n[\s\S]*?^# <<< loadout:\1(?:\n|$)/gm;

/** Replaces the block of `source` by `lines`, or removes it when there are none. */
export function setBlock(buffer, source, lines, file) {
  const text = buffer?.toString("latin1") ?? "";
  const rows = text.split("\n");
  const at = (marker) => rows.flatMap((row, index) => (row.replace(/\r$/, "") === marker ? [index] : []));
  const [from, to] = [at(start(source)), at(end(source))];
  if (from.length > 1 || from.length !== to.length || from[0] > to[0]) {
    throw new UserError(`${file}: the loadout:${source} block is damaged, fix its markers by hand`);
  }
  const block = lines.length > 0 ? [start(source), ...lines, end(source)] : [];
  if (from.length === 1) rows.splice(from[0], to[0] - from[0] + 1, ...block);
  else if (block.length > 0) {
    if (rows.at(-1) !== "") rows.push("");
    rows.splice(rows.length - 1, 0, ...block);
  }
  return Buffer.from(rows.join("\n"), "latin1");
}

/** True when nothing but loadout blocks is left in the file. */
export const isOnlyBlocks = (buffer) =>
  buffer.toString("latin1").replaceAll("\r\n", "\n").replace(ANY_BLOCK, "").trim() === "";
