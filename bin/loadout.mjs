#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as commands from "../lib/commands.mjs";
import { UserError } from "../lib/util.mjs";

const USAGE = `Usage: node bin/loadout.mjs <command>

  check                                Validate the items and the configuration
  list                                 Show every item and where it is used
  link <project> <path>                Record where a project lives on this machine
  status [project...] [--global]       Compare what is deployed with the sources
  sync [project...] [--global]         Deploy; everything when nothing is named
  remove <project...> | --global       Remove what was deployed
         --global --tool <tool>        Only what was deployed for that tool
  restore [backup]                     Undo a run, or list the backups

Options: --dry-run (sync, remove, restore), --force (sync, remove, restore)`;

const FLAGS = {
  check: [],
  list: [],
  link: [],
  status: ["global"],
  sync: ["global", "dry-run", "force"],
  remove: ["global", "dry-run", "force", "tool"],
  restore: ["dry-run", "force"],
};

/** Names and patterns come from projects: they must not drive the terminal. */
const printable = (message) => String(message).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, "\ufffd");

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(FLAGS, command ?? "")) {
    console.log(USAGE);
    return command === undefined || command === "--help" ? 0 : 1;
  }
  let parsed;
  try {
    const options = Object.fromEntries(
      FLAGS[command].map((flag) => [flag, flag === "tool" ? { type: "string" } : { type: "boolean", default: false }]),
    );
    parsed = parseArgs({ args, options, allowPositionals: true });
  } catch (error) {
    throw new UserError(error.message);
  }
  const { values, positionals } = parsed;
  const context = {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    home: os.homedir(),
    cwd: process.cwd(),
    log: (message) => console.log(printable(message)),
  };
  return commands[command](context, { ...values, dryRun: values["dry-run"], names: positionals });
}

try {
  process.exitCode = main();
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(printable(error.message));
  process.exitCode = 1;
}
