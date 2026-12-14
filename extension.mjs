// Extension: decision-playground
// Explorer canvas for Copilot decision models (decisions.ask).

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { joinSession, createCanvas, CanvasError } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { loadSamples, findSample } from "./lib/samples.mjs";
import { listModels, ask, toContext } from "./lib/decisions.mjs";
import { readHistory, appendHistory, clearHistory } from "./lib/history.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const STATIC = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/index.html": ["index.html", "text/html; charset=utf-8"],
    "/app.mjs": ["app.mjs", "text/javascript; charset=utf-8"],
    "/pricing.mjs": ["pricing.mjs", "text/javascript; charset=utf-8"],
    "/styles.css": ["styles.css", "text/css; charset=utf-8"],
};
const VENDOR_ROOT = join(here, "public", "vendor");
const VENDOR_TYPES = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8" };
const MAX_BODY = 2 * 1024 * 1024;

async function serveVendor(path, res) {
    const file = normalize(join(VENDOR_ROOT, decodeURIComponent(path.slice("/vendor/".length))));
    const type = VENDOR_TYPES[extname(file)];
    if (!file.startsWith(VENDOR_ROOT + sep) || !type) return false;
    try {
        const body = await readFile(file);
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "max-age=3600" });
        res.end(body);
        return true;
    } catch {
        return false;
    }
}

// instanceId → { server, url, clients:Set<res>, state:{ scenario?, run? } }
const instances = new Map();
let session;

function broadcast(entry, event, data) {
    if (event === "scenario") entry.state.scenario = data;
    if (event === "run") entry.state.run = data;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of entry.clients) res.write(payload);
}

function resolveScenario(input = {}) {
    let scenario;
    if (input.sample) {
        const sample = findSample(input.sample);
        if (!sample) throw new CanvasError("unknown_sample", `Unknown sample '${input.sample}'. Known: ${loadSamples().samples.map((s) => s.id).join(", ")}`);
        scenario = { sample: sample.id, context: sample.context, questions: sample.questions };
    }
    if (input.context !== undefined) scenario = { ...scenario, sample: undefined, context: toContext(input.context) };
    if (input.questions !== undefined) scenario = { ...scenario, sample: undefined, questions: input.questions };
    if (input.model !== undefined) scenario = { ...scenario, model: input.model };
    return scenario;
}

async function runAsk(request, origin) {
    const clean = { ...request, purpose: "decision-playground" };
    if (!clean.model) delete clean.model;
    if (!clean.timeoutMs) delete clean.timeoutMs;
    const outcome = await ask(session, clean);
    const run = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), origin, request: clean, ...outcome };
    await appendHistory(run).catch((e) => session.log(`decision-playground: history write failed: ${e.message}`, { level: "warning", ephemeral: true }));
    return run;
}

function sendJson(res, status, body) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
}

async function readJson(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) throw Object.assign(new Error("Request body too large"), { status: 413 });
        chunks.push(chunk);
    }
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function handler(entry) {
    return async (req, res) => {
        try {
            const url = new URL(req.url, "http://127.0.0.1");
            const path = url.pathname;
            if (req.method === "GET" && STATIC[path]) {
                const [file, type] = STATIC[path];
                res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
                return res.end(await readFile(join(here, "public", file)));
            }
            if (req.method === "GET" && path.startsWith("/vendor/") && await serveVendor(path, res)) return;
            if (req.method === "GET" && path === "/events") {
                res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
                res.write(": connected\n\n");
                entry.clients.add(res);
                const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
                req.on("close", () => { clearInterval(ping); entry.clients.delete(res); });
                return;
            }
            if (req.method === "GET" && path === "/api/state") return sendJson(res, 200, entry.state);
            if (req.method === "GET" && path === "/api/models") return sendJson(res, 200, await listModels(session, { refresh: url.searchParams.has("refresh") }));
            if (req.method === "GET" && path === "/api/samples") return sendJson(res, 200, loadSamples());
            if (req.method === "GET" && path === "/api/history") return sendJson(res, 200, await readHistory());
            if (req.method === "DELETE" && path === "/api/history") { await clearHistory(); return sendJson(res, 200, { ok: true }); }
            if (req.method === "POST" && path === "/api/ask") {
                const body = await readJson(req);
                const run = await runAsk(body.request ?? {}, "ui");
                entry.state.run = run;
                return sendJson(res, 200, run);
            }
            if (req.method === "POST" && path === "/api/compare") {
                const body = await readJson(req);
                const models = Array.isArray(body.models) ? body.models.slice(0, 6) : [];
                const runs = [];
                // Sequential to stay clear of the connection's `overloaded` limit.
                for (const model of models) runs.push(await runAsk({ ...body.request, model }, "compare"));
                return sendJson(res, 200, runs);
            }
            sendJson(res, 404, { error: "not found" });
        } catch (error) {
            sendJson(res, error.status ?? 500, { error: error.message });
        }
    };
}

async function ensureInstance(instanceId) {
    let entry = instances.get(instanceId);
    if (entry) return entry;
    entry = { clients: new Set(), state: {} };
    entry.server = createServer(handler(entry));
    await new Promise((resolve) => entry.server.listen(0, "127.0.0.1", resolve));
    entry.url = `http://127.0.0.1:${entry.server.address().port}/`;
    instances.set(instanceId, entry);
    return entry;
}

function instanceFor(ctx) {
    const entry = instances.get(ctx.instanceId);
    if (!entry) throw new CanvasError("not_open", `Canvas instance '${ctx.instanceId}' is not open.`);
    return entry;
}

const actionHandlers = {
    list_models: async ({ input }) => listModels(session, { refresh: !!input?.refresh }),
    list_samples: async () => loadSamples().samples.map((s) => ({ id: s.id, title: s.title, blurb: s.blurb, contextKind: s.context.kind, questions: s.questions.map((q) => `${q.name} (${q.kind})`) })),
    load_scenario: async (ctx) => {
        const scenario = resolveScenario(ctx.input ?? {});
        if (!scenario) throw new CanvasError("empty_scenario", "Provide sample, or context and/or questions.");
        broadcast(instanceFor(ctx), "scenario", scenario);
        return { loaded: true, scenario };
    },
    ask: async (ctx) => {
        const entry = instanceFor(ctx);
        const scenario = resolveScenario(ctx.input ?? {});
        if (!scenario?.context || !scenario?.questions?.length) throw new CanvasError("empty_scenario", "Provide sample, or both context and questions.");
        broadcast(entry, "scenario", scenario);
        broadcast(entry, "pending", { model: scenario.model ?? null });
        const run = await runAsk({ model: scenario.model, context: scenario.context, questions: scenario.questions, timeoutMs: ctx.input?.timeoutMs }, "agent");
        broadcast(entry, "run", run);
        return run.ok
            ? { model: run.result.model, latencyMs: run.result.latencyMs, usage: run.result.usage, answers: run.result.answers }
            : { error: run.error };
    },
};

const [declaration] = manifest.canvases;

session = await joinSession({
    canvases: { definitions: [
        createCanvas({
            ...declaration,
            actions: declaration.actions.map((action) => ({ ...action, handler: actionHandlers[action.name] })),
            open: async (ctx) => {
                const entry = await ensureInstance(ctx.instanceId);
                const scenario = resolveScenario(ctx.input ?? {});
                if (scenario) broadcast(entry, "scenario", scenario);
                return { title: "Decision Models Playground", url: entry.url };
            },
            onClose: async (ctx) => {
                const entry = instances.get(ctx.instanceId);
                if (!entry) return;
                instances.delete(ctx.instanceId);
                for (const res of entry.clients) res.end();
                await new Promise((resolve) => entry.server.close(() => resolve()));
            },
        }),
    ] },
});
