// Run history persisted per user under $COPILOT_HOME/extensions/<name>/artifacts.
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_ENTRIES = 50;
const dir = join(process.env.COPILOT_HOME || join(homedir(), ".copilot"), "extensions", "decision-playground", "artifacts");
const file = join(dir, "history.json");

export async function readHistory() {
    try {
        const parsed = JSON.parse(await readFile(file, "utf8"));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function writeHistory(entries) {
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(entries, null, 2));
    await rename(tmp, file);
}

let queue = Promise.resolve();
function serialized(fn) {
    const next = queue.then(fn, fn);
    queue = next.catch(() => {});
    return next;
}

export function appendHistory(entry) {
    return serialized(async () => {
        const entries = await readHistory();
        entries.unshift(entry);
        await writeHistory(entries.slice(0, MAX_ENTRIES));
        return entry;
    });
}

export function clearHistory() {
    return serialized(() => writeHistory([]));
}
