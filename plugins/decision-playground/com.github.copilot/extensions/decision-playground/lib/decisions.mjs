// Backends for `models.list` (decisionModels) and `decisions.ask`.
//
// 1. "app": the joined session's own JSON-RPC connection. JoinedSession only
//    exposes session-scoped RPCs, so we call the sessionless server methods on
//    its connection directly. Works when the host runtime has DECISIONS_API on.
// 2. "cli": a private, lazily-started runtime spawned from the installed
//    `copilot` CLI with COPILOT_CLI_ENABLED_FEATURE_FLAGS=DECISIONS_API. No
//    session is created, so no extensions/plugins load in it.
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { homedir } from "node:os";

const CACHE_MS = 60_000;
let cache;
let backend; // "app" | "cli"
let cliClientPromise;
let cliPath;

const appConnection = (session) => {
    const c = session?.connection;
    if (!c || typeof c.sendRequest !== "function") throw new Error("Session JSON-RPC connection is unavailable.");
    return c;
};

async function findCli() {
    const override = process.env.DECISION_PLAYGROUND_COPILOT_CLI;
    const dirs = [...(process.env.PATH ?? "").split(delimiter), "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin")];
    const candidates = override ? [override] : dirs.filter(Boolean).map((d) => join(d, "copilot"));
    for (const p of candidates) {
        try { await access(p, constants.X_OK); return p; } catch { /* next */ }
    }
    throw new Error("Could not find the `copilot` CLI to start a decisions-enabled runtime (set DECISION_PLAYGROUND_COPILOT_CLI).");
}

function cliClient() {
    cliClientPromise ??= (async () => {
        const { CopilotClient, RuntimeConnection } = await import("@microsoft/copilot-sdk");
        cliPath = await findCli();
        const flags = new Set((process.env.COPILOT_CLI_ENABLED_FEATURE_FLAGS ?? "").split(",").filter(Boolean));
        flags.add("DECISIONS_API");
        const client = new CopilotClient({
            mode: "coding-agent",
            runtime: RuntimeConnection.forSpawnedStdio({ path: cliPath, env: { ...process.env, COPILOT_CLI_ENABLED_FEATURE_FLAGS: [...flags].join(",") } }),
            observability: { logLevel: "error" },
        });
        await client.start();
        const stop = () => { client.stop().catch(() => {}); };
        process.once("exit", stop);
        process.once("SIGTERM", () => { stop(); process.exit(0); });
        return client;
    })().catch((error) => { cliClientPromise = undefined; throw error; });
    return cliClientPromise;
}

async function listVia(which, session) {
    if (which === "app") {
        const list = await appConnection(session).sendRequest("models.list", {});
        return Array.isArray(list?.decisionModels) && list.decisionModels.length ? list.decisionModels : null;
    }
    const client = await cliClient();
    const models = await client.decisions.listModels();
    return models.length ? models : null;
}

export async function listModels(session, { refresh = false } = {}) {
    if (!refresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
    const notes = [];
    let value;
    for (const which of ["app", "cli"]) {
        try {
            const models = await listVia(which, session);
            if (models) {
                backend = which;
                value = { backend: which, models, ...(which === "cli" ? { cliPath, note: "Host runtime has DECISIONS_API off; using a private runtime from the installed copilot CLI with the flag enabled." } : {}) };
                break;
            }
            notes.push(`${which}: no decisionModels reported`);
        } catch (error) {
            notes.push(`${which}: ${error?.message ?? error}`);
        }
    }
    value ??= { backend: null, models: [], note: notes.join(" · ") };
    cache = { at: Date.now(), value };
    return value;
}

async function askVia(which, session, request) {
    if (which === "app") return appConnection(session).sendRequest("decisions.ask", request);
    const client = await cliClient();
    const { byName: _byName, ...result } = await client.decisions.ask(request);
    return result;
}

export async function ask(session, request) {
    const started = Date.now();
    if (!backend) await listModels(session);
    const order = backend === "app" ? ["app", "cli"] : ["cli", "app"];
    let lastError;
    for (const which of order) {
        try {
            const result = await askVia(which, session, request);
            backend = which;
            return { ok: true, backend: which, result, wallMs: Date.now() - started };
        } catch (error) {
            lastError = normalizeError(error);
            // Only fall through to the other backend when this one can't serve decisions at all.
            if (!["notEnabled", "startup"].includes(lastError.kind)) return { ok: false, backend: which, error: lastError, wallMs: Date.now() - started };
        }
    }
    return { ok: false, backend: order.at(-1), error: lastError, wallMs: Date.now() - started };
}

function normalizeError(error) {
    const data = error?.data && typeof error.data === "object" ? error.data : undefined;
    const kind = data?.kind ?? (/copilot CLI|spawn|ENOENT|Could not resolve/i.test(error?.message ?? "") ? "startup" : "unknown");
    return {
        kind,
        message: error?.message ?? String(error),
        code: error?.code,
        violations: data?.violations,
        statusCode: data?.statusCode,
        retryAfterMs: data?.retryAfterMs,
    };
}

export function toContext(context) {
    if (context == null) return undefined;
    if (typeof context === "string") return { kind: "text", text: context };
    if (typeof context === "object" && (context.kind === "text" || context.kind === "json")) return context;
    return { kind: "json", value: context };
}
