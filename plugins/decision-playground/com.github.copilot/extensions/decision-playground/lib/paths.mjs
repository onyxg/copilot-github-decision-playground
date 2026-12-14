// Per-user data lives outside the install folder so plugin updates never touch it.
import { homedir } from "node:os";
import { join } from "node:path";

export const DATA_HOME = process.env.DECISION_PLAYGROUND_DATA
    || join(process.env.COPILOT_HOME || join(homedir(), ".copilot"), "plugin-data", "decision-playground");
