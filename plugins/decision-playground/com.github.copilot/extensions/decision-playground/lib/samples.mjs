// Sample scenarios and question templates, stored in SQLite (samples.db in DATA_HOME).
// data/samples.sql is the editable seed; the database is rebuilt whenever the seed is newer.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_HOME } from "./paths.mjs";

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const SEED = join(DATA_DIR, "samples.sql");
const DB = join(DATA_HOME, "samples.db");

const mtime = (file) => { try { return statSync(file).mtimeMs; } catch { return -1; } };

function ensureDb() {
    if (mtime(DB) >= mtime(SEED)) return;
    mkdirSync(DATA_HOME, { recursive: true });
    const tmp = `${DB}.${process.pid}.tmp`;
    rmSync(tmp, { force: true });
    const db = new DatabaseSync(tmp);
    try {
        db.exec(readFileSync(SEED, "utf8"));
    } finally {
        db.close();
    }
    renameSync(tmp, DB);
}

function toQuestion(row) {
    const q = { name: row.name, kind: row.kind, instructions: row.instructions };
    if (row.when_true) q.whenTrue = row.when_true;
    if (row.when_false) q.whenFalse = row.when_false;
    if (row.kind === "choice") q.options = JSON.parse(row.options);
    if (row.kind === "score") q.levels = JSON.parse(row.options);
    return q;
}

let cache;
let cachedAt = -1;

export function loadSamples() {
    ensureDb();
    if (cache && cachedAt === mtime(DB)) return cache;
    const db = new DatabaseSync(DB, { readOnly: true });
    try {
        const questions = Map.groupBy(
            db.prepare("SELECT * FROM questions ORDER BY scenario_id, position").all(),
            (row) => row.scenario_id,
        );
        const samples = db.prepare("SELECT * FROM scenarios ORDER BY position").all().map((s) => ({
            id: s.id,
            title: s.title,
            blurb: s.blurb,
            context: s.context_kind === "json" ? { kind: "json", value: JSON.parse(s.context) } : { kind: "text", text: s.context },
            questions: (questions.get(s.id) ?? []).map(toQuestion),
        }));
        const templates = db.prepare("SELECT * FROM question_templates ORDER BY position").all().map((t) => ({ label: t.label, q: toQuestion(t) }));
        cache = { samples, templates };
        cachedAt = mtime(DB);
        return cache;
    } finally {
        db.close();
    }
}

export function findSample(id) {
    return loadSamples().samples.find((s) => s.id === id);
}
