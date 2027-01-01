import claude from "./claude.mjs";

export const adapters = { claude };

/** Every tool an item may target, including those whose adapter does not exist yet. */
export const TOOLS = ["claude", "opencode", "vibe"];
