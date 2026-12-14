import { estimateCost, formatUsd, usageOf, rateFor, PRICING_SOURCE, PRICING_AS_OF } from "/pricing.mjs";

const { samples: SAMPLES, templates: QUESTION_TEMPLATES } = await fetch("/api/samples")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch((err) => { console.error("Could not load samples", err); return { samples: [], templates: [] }; });

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (p) => `${(p * 100).toFixed(p >= 0.995 || p <= 0.005 ? 1 : 0)}%`;
const clone = (v) => JSON.parse(JSON.stringify(v));
const OPTION_VALUE = /^[A-Za-z0-9._:/@-]{1,64}$/;
const DEFAULT_LIMITS = { maxQuestions: 32, minOptions: 2, maxOptions: 10, minLevels: 2, maxLevels: 10 };
const KIND_ICON = { boolean: "toggle-on", choice: "list-ul", score: "gauge" };
const KIND_LABEL = { boolean: "Yes / no", choice: "Choice", score: "Score" };
const DEFAULT_PICK = "__default";
const CUSTOM_PICK = "__custom";

const state = {
    models: [],
    backend: null,
    modelsNote: "",
    model: "",
    customModel: "",
    timeoutMs: null,
    ctxKind: "text",
    contextText: "",
    questions: [],
    scenario: { sample: null, title: "Untitled scenario", blurb: "", edited: false },
    lastRun: null,
    compareRuns: null,
    busy: 0,
    open: new Set(),
    codeTab: "json",
    notice: null,
};

// ---------- theme ----------
function applyTheme() {
    const root = document.documentElement;
    const hint = `${root.getAttribute("data-color-mode") ?? ""} ${root.getAttribute("data-theme-tone") ?? ""} ${root.getAttribute("data-theme") ?? ""}`.toLowerCase();
    const dark = hint.includes("dark") || (!hint.includes("light") && matchMedia("(prefers-color-scheme: dark)").matches);
    root.classList.toggle("wa-dark", dark);
    root.classList.toggle("wa-light", !dark);
}
applyTheme();
new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-mode", "data-theme-tone", "data-theme"] });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

const toast = (message, variant = "neutral") => $("#toast").create?.(message, { variant, duration: 3000 });

// ---------- models ----------
const defaultModel = () => state.models.find((m) => m.isDefault);
const effectiveModel = () => state.customModel || state.model;
const currentModelInfo = () => state.models.find((m) => m.id === (effectiveModel() || defaultModel()?.id));
const limits = () => ({ ...DEFAULT_LIMITS, ...(currentModelInfo()?.limits ?? {}) });
const backendLabel = (b) => (b === "app" ? "App runtime" : b === "cli" ? "Private CLI runtime (DECISIONS_API on)" : "Unavailable");

async function loadModels(refresh = false) {
    $("#refreshModels").loading = true;
    try {
        const res = await fetch(`/api/models${refresh ? "?refresh=1" : ""}`).then((r) => r.json());
        state.models = res.models ?? [];
        state.backend = res.backend ?? null;
        state.modelsNote = res.note ?? "";
    } catch (e) {
        state.models = [];
        state.backend = null;
        state.modelsNote = `Could not load models: ${e.message}`;
    }
    $("#refreshModels").loading = false;
    if (!state.backend) setNotice({ variant: "danger", title: "Decisions API unavailable", body: esc(state.modelsNote) });
    await renderModels();
    updateCompare();
    if (refresh) toast(`${state.models.length} decision model${state.models.length === 1 ? "" : "s"} loaded`, "success");
}

async function renderModels() {
    const sel = $("#model");
    const def = defaultModel();
    const opts = [`<wa-option value="${DEFAULT_PICK}">Runtime default${def ? ` · ${esc(def.id)}` : ""}</wa-option>`];
    if (state.customModel) opts.push(`<wa-option value="${CUSTOM_PICK}">Custom · ${esc(state.customModel)}</wa-option>`);
    for (const m of state.models) opts.push(`<wa-option value="${esc(m.id)}">${esc(m.id)}</wa-option>`);
    sel.innerHTML = opts.join("");
    sel.placeholder = state.backend ? "Model" : "No models";
    await customElements.whenDefined("wa-select");
    const known = state.models.some((m) => m.id === state.model);
    sel.value = state.customModel ? CUSTOM_PICK : known ? state.model : DEFAULT_PICK;
    renderModelInfo();
}

function renderModelInfo() {
    const m = currentModelInfo();
    const l = m?.limits;
    const rows = [
        ["Backend", backendLabel(state.backend)],
        ["Models", state.models.length],
    ];
    if (m) {
        rows.push(["Selected", m.id]);
        if (m.upstreamModel) rows.push(["Upstream", m.upstreamModel]);
        rows.push(["Refusals", m.supportsRefusals ? "Can refuse" : "Never refuses"]);
    }
    if (l) {
        rows.push(["Questions", `up to ${l.maxQuestions}`], ["Options", `${l.minOptions}–${l.maxOptions}`], ["Levels", `${l.minLevels}–${l.maxLevels}`], ["Request", `${Math.round(l.maxRequestBytes / 1024)} KB max`]);
        if (l.contextPlusQuestionTokens) rows.push(["Tokens", `${l.contextPlusQuestionTokens.toLocaleString()} context + question`]);
    }
    $("#modelInfo").innerHTML = `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${state.backend ? "" : `<div class="warn">${esc(state.modelsNote)}</div>`}`;
    $("#backendLine").textContent = state.backend ? `${state.models.length} model${state.models.length === 1 ? "" : "s"} from the ${backendLabel(state.backend).toLowerCase()}.` : state.modelsNote;
}

// ---------- scenario ----------
function setScenario({ context, questions, model, sample }, origin = "sample") {
    if (context) {
        state.ctxKind = context.kind === "json" ? "json" : "text";
        state.contextText = context.kind === "json" ? JSON.stringify(context.value, null, 2) : (context.text ?? "");
    }
    if (questions) state.questions = clone(questions);
    if (model !== undefined) {
        const id = model ?? "";
        const known = !id || state.models.some((m) => m.id === id);
        state.model = known ? id : "";
        state.customModel = known ? "" : id;
        $("#customModel").value = state.customModel;
        renderModels();
    }
    const s = SAMPLES.find((x) => x.id === sample);
    state.scenario = s
        ? { sample: s.id, title: s.title, blurb: s.blurb, edited: false }
        : origin === "agent"
            ? { sample: null, title: "Scenario from the agent", blurb: "Loaded through the canvas ask or load_scenario action.", edited: false }
            : origin === "history"
                ? { sample: null, title: "Restored run", blurb: "Scenario restored from history.", edited: false }
                : { sample: null, title: "Blank scenario", blurb: "Write your own context and questions.", edited: false };
    state.open.clear();
    state.lastRun = null;
    state.compareRuns = null;
    clearNotice();
    renderAll();
}

function markEdited() {
    if (!state.scenario.edited) {
        state.scenario.edited = true;
        renderScenarioHead();
    }
}

function renderScenarioHead() {
    const { title, blurb, edited } = state.scenario;
    $("#scenarioTitle").innerHTML = `${esc(title)}${edited ? ` <wa-badge variant="neutral" appearance="outlined" pill>Edited</wa-badge>` : ""}`;
    $("#scenarioBlurb").textContent = blurb;
    for (const list of $$(".nav-list")) {
        list.innerHTML = SAMPLES.map((s) => `<button class="nav-item" role="listitem" data-sample="${s.id}" aria-current="${state.scenario.sample === s.id}" title="${esc(s.blurb)}">${esc(s.title)}<span class="n">${s.questions.length}</span></button>`).join("")
            + `<div class="nav-sep" role="separator"></div><button class="nav-item blank" role="listitem" data-sample="__blank"><wa-icon name="plus"></wa-icon>Blank scenario</button>`;
    }
}

function renderAll() {
    renderScenarioHead();
    renderContext();
    renderLedger();
    renderCode();
}

// ---------- context ----------
function renderContext() {
    $("#context").value = state.contextText;
    $("#context").classList.toggle("json", state.ctxKind === "json");
    $("#ctxKind").value = state.ctxKind;
    validateContext();
}

function buildContext() {
    if (state.ctxKind === "json") return { kind: "json", value: JSON.parse(state.contextText || "{}") };
    return { kind: "text", text: state.contextText };
}

function validateContext() {
    let msg = "";
    if (state.ctxKind === "json") {
        try {
            const v = JSON.parse(state.contextText || "{}");
            const okShape = (v && typeof v === "object" && !Array.isArray(v)) || (Array.isArray(v) && v.every((x) => x && typeof x === "object" && !Array.isArray(x)));
            if (!okShape) msg = "JSON context must be an object or an array of objects.";
        } catch (e) { msg = `Invalid JSON: ${e.message}`; }
    }
    $("#ctxError").textContent = msg;
    $("#ctxBadge").textContent = msg ? "· invalid" : "";
    const chars = state.contextText.length;
    $("#ctxStats").textContent = `${chars.toLocaleString()} character${chars === 1 ? "" : "s"}`;
    return !msg;
}

// ---------- questions ----------
function uniqueName(base, except = -1) {
    const names = new Set(state.questions.filter((_, i) => i !== except).map((q) => q.name));
    let n = base, i = 2;
    while (names.has(n)) n = `${base}_${i++}`;
    return n;
}

function blankQuestion(kind) {
    if (kind === "boolean") return { name: uniqueName("q"), kind, instructions: "" };
    if (kind === "choice") return { name: uniqueName("q"), kind, instructions: "", options: [{ value: "a", description: "" }, { value: "b", description: "" }] };
    return { name: uniqueName("q"), kind, instructions: "", levels: [{ label: "Low", description: "" }, { label: "Medium", description: "" }, { label: "High", description: "" }] };
}

function convertQuestion(q, kind) {
    const base = { name: q.name, kind, instructions: q.instructions, whenTrue: q.whenTrue, whenFalse: q.whenFalse };
    if (kind === "boolean") return base;
    if (kind === "choice") return { ...base, options: q.options ?? (q.levels ?? [{ label: "a" }, { label: "b" }]).map((l) => ({ value: l.label.replace(/[^A-Za-z0-9._:/@-]/g, "_") || "opt", description: l.description ?? "" })) };
    return { ...base, levels: q.levels ?? (q.options ?? [{ value: "Low" }, { value: "High" }]).map((o) => ({ label: o.value, description: o.description ?? "" })) };
}

function cleanQuestion(q) {
    const out = { name: q.name, kind: q.kind, instructions: q.instructions };
    if (q.kind === "boolean") {
        if (q.whenTrue?.trim()) out.whenTrue = q.whenTrue;
        if (q.whenFalse?.trim()) out.whenFalse = q.whenFalse;
    } else if (q.kind === "choice") out.options = q.options.map((o) => ({ value: o.value, description: o.description ?? "" }));
    else out.levels = q.levels.map((lv) => ({ label: lv.label, description: lv.description ?? "" }));
    return out;
}

function questionProblems(q, l = limits(), others = []) {
    const w = [];
    const n = q.name || "(unnamed)";
    if (!q.name?.trim()) w.push("Give the question an answer key.");
    else if (others.some((o) => o.name === q.name)) w.push(`The answer key "${n}" is already used.`);
    if (!q.instructions?.trim()) w.push(`"${n}" has no question text.`);
    if (q.kind === "choice") {
        if (q.options.length < l.minOptions || q.options.length > l.maxOptions) w.push(`"${n}" needs ${l.minOptions}–${l.maxOptions} options (has ${q.options.length}).`);
        const bad = q.options.find((o) => !OPTION_VALUE.test(o.value));
        if (bad) w.push(`"${n}": option value "${bad.value}" can only use letters, digits and ._:/@- (1–64 chars).`);
        if (new Set(q.options.map((o) => o.value)).size !== q.options.length) w.push(`"${n}" has duplicate option values.`);
    }
    if (q.kind === "score") {
        if (q.levels.length < l.minLevels || q.levels.length > l.maxLevels) w.push(`"${n}" needs ${l.minLevels}–${l.maxLevels} levels (has ${q.levels.length}).`);
        if (q.levels.some((x) => !x.label?.trim())) w.push(`"${n}" has an empty level label.`);
        if (new Set(q.levels.map((x) => x.label)).size !== q.levels.length) w.push(`"${n}" has duplicate level labels.`);
    }
    return w;
}

function warnings() {
    const l = limits();
    const w = [];
    if (!state.questions.length) w.push("Add at least one question.");
    if (state.questions.length > l.maxQuestions) w.push(`Too many questions (${state.questions.length} of ${l.maxQuestions}).`);
    state.questions.forEach((q, i) => w.push(...questionProblems(q, l, state.questions.slice(0, i))));
    if (!state.contextText.trim()) w.push("The context is empty. Add it on the Context tab.");
    else if (!validateContext()) w.push("The JSON context is invalid. Fix it on the Context tab.");
    return w;
}

function buildRequest() {
    const req = {};
    const model = effectiveModel();
    if (model) req.model = model;
    try { req.context = buildContext(); } catch { req.context = { kind: "json", value: "<invalid JSON>" }; }
    req.questions = state.questions.map(cleanQuestion);
    if (state.timeoutMs) req.timeoutMs = state.timeoutMs;
    return req;
}

// ---------- notices ----------
function setNotice(n) { state.notice = n; renderNotice(); }
function clearNotice() { state.notice = null; renderNotice(); }
function renderNotice() {
    const n = state.notice;
    $("#notice").innerHTML = n ? `<wa-callout variant="${n.variant}" size="s">
        <wa-icon slot="icon" name="${n.variant === "danger" ? "circle-exclamation" : "triangle-exclamation"}"></wa-icon>
        <strong>${esc(n.title)}</strong>${n.body ? `<div>${n.body}</div>` : ""}</wa-callout>` : "";
}

// ---------- ledger ----------
const runsShown = () => state.compareRuns ?? (state.lastRun ? [state.lastRun] : []);
const runModel = (r) => (r.ok ? r.result.model : r.request.model) || "default";

function answerFor(run, q) {
    if (!run) return null;
    if (!run.ok) return { error: run.error };
    const a = run.result.answers.find((x) => x.name === q.name);
    if (!a) return null;
    const asked = run.request.questions?.find((x) => x.name === q.name);
    const stale = asked && JSON.stringify(asked) !== JSON.stringify(cleanQuestion(q));
    return { a, stale };
}

function verdictKey(entry) {
    if (!entry || entry.error) return null;
    const { a } = entry;
    return a.kind === "boolean" ? String(a.probability >= 0.5) : a.kind === "choice" ? a.value : a.kind === "score" ? a.level : a.kind;
}

function modelsDisagree(q, runs) {
    return new Set(runs.map((r) => verdictKey(answerFor(r, q))).filter((k) => k != null)).size > 1;
}

function answerCell(entry, run) {
    const model = run && state.compareRuns ? `<span class="ans-model">${esc(runModel(run))}</span>` : "";
    if (!entry) return `<div class="ans">${model}<div class="ans-top"><span class="verdict none">${state.lastRun || state.compareRuns ? "Not asked" : "—"}</span></div></div>`;
    if (entry.error) return `<div class="ans" title="${esc(entry.error.message)}">${model}<div class="ans-top"><span class="verdict err">${esc(entry.error.kind)}</span></div></div>`;
    const { a, stale } = entry;
    const st = stale ? ` style="opacity:.45" title="The question changed since this run. Ask again to refresh."` : "";
    if (a.kind === "refused") return `<div class="ans"${st}>${model}<div class="ans-top"><span class="verdict refused">Refused</span></div></div>`;
    if (a.kind === "boolean") {
        const yes = a.probability >= 0.5;
        return `<div class="ans"${st}>${model}<div class="ans-top"><span class="verdict ${yes ? "yes" : "no"}">${yes ? "Yes" : "No"}</span><span class="p">${pct(yes ? a.probability : 1 - a.probability)}</span></div>
            <span class="meter ${yes ? "yes" : "no"}"><i style="--p:${a.probability.toFixed(4)}"></i></span></div>`;
    }
    if (a.kind === "choice") {
        const top = Math.max(...a.probabilities.map((p) => p.probability));
        return `<div class="ans"${st}>${model}<div class="ans-top"><span class="verdict">${esc(a.value)}</span>${a.tied ? `<span class="tied">tied</span>` : ""}<span class="p">${pct(top)}</span></div>
            <span class="meter"><i style="--p:${top.toFixed(4)}"></i></span></div>`;
    }
    const n = a.probabilities.length;
    const pos = n > 1 ? a.score / (n - 1) : 0.5;
    return `<div class="ans"${st}>${model}<div class="ans-top"><span class="verdict">${esc(a.level)}</span>${a.tied ? `<span class="tied">tied</span>` : ""}<span class="p">${a.score.toFixed(2)} / ${n - 1}</span></div>
        <span class="meter score" title="Expected score ${a.score.toFixed(2)}"><i style="--p:${pos.toFixed(4)}"></i></span></div>`;
}

function skeletonCell() {
    return `<div class="ans"><wa-skeleton effect="sheen" style="width:70%"></wa-skeleton><wa-skeleton class="thin" effect="sheen"></wa-skeleton></div>`;
}

function distribution(q, entry, run) {
    const head = state.compareRuns && run ? `<div class="dist-model">${esc(runModel(run))}</div>` : "";
    if (!entry?.a || entry.a.kind === "refused") {
        if (entry?.a?.kind === "refused") return `<div>${head}<div class="dist-meta">The model declined to answer.</div></div>`;
        if (entry?.error) return `<div>${head}<div class="dist-meta">${esc(entry.error.message)}</div></div>`;
        return "";
    }
    const a = entry.a;
    let rows;
    if (a.kind === "boolean") {
        rows = [["yes", a.probability, q.whenTrue], ["no", 1 - a.probability, q.whenFalse]];
    } else if (a.kind === "choice") {
        const desc = Object.fromEntries((q.options ?? []).map((o) => [o.value, o.description]));
        rows = a.probabilities.map((p) => [p.value, p.probability, desc[p.value]]);
    } else {
        const desc = Object.fromEntries((q.levels ?? []).map((o) => [o.label, o.description]));
        rows = a.probabilities.map((p) => [p.label, p.probability, desc[p.label]]);
    }
    const winner = a.kind === "boolean" ? (a.probability >= 0.5 ? "yes" : "no") : a.kind === "choice" ? a.value : a.level;
    const meta = a.kind === "boolean" ? `p(yes) = ${a.probability.toFixed(3)}`
        : `confidence ${a.confidence.toFixed(2)}${a.vendorConfidence != null ? ` · vendor ${a.vendorConfidence.toFixed(2)}` : ""}${a.kind === "score" ? ` · expected score ${a.score.toFixed(2)}` : ""}${a.tied ? " · tied" : ""}`;
    return `<div>${head}<div class="dist">${rows.map(([label, p, d]) => {
        const win = label === winner;
        return `<span class="lbl ${win ? "win" : ""}" style="${win ? "color:var(--fg);font-weight:600" : ""}">${esc(label)}${d ? `<small>${esc(d)}</small>` : ""}</span>
            <span class="meter ${a.kind === "boolean" ? (label === "yes" ? "yes" : "no") : ""}"><i style="--p:${p.toFixed(4)}"></i></span>
            <span class="pct ${win ? "win" : ""}">${pct(p)}</span>`;
    }).join("")}</div><div class="dist-meta">${meta}</div></div>`;
}

function definition(q) {
    if (q.kind === "boolean") {
        if (!q.whenTrue && !q.whenFalse) return `<div class="dist-meta">Yes / no, without extra guidance.</div>`;
        return `<div class="dist">${q.whenTrue ? `<span class="lbl">yes</span><span class="quiet" style="grid-column:span 2">${esc(q.whenTrue)}</span>` : ""}${q.whenFalse ? `<span class="lbl">no</span><span class="quiet" style="grid-column:span 2">${esc(q.whenFalse)}</span>` : ""}</div>`;
    }
    const items = q.kind === "choice" ? q.options.map((o) => [o.value, o.description]) : q.levels.map((l, i) => [`${i} · ${l.label}`, l.description]);
    return `<div class="dist">${items.map(([k, d]) => `<span class="lbl">${esc(k)}</span><span class="quiet" style="grid-column:span 2">${esc(d)}</span>`).join("")}</div>`;
}

function renderLedger() {
    const l = limits();
    $("#qCount").textContent = state.questions.length ? `${state.questions.length}` : "";
    const runs = runsShown();
    const cols = state.busy || Math.max(1, runs.length);
    const ledger = $("#ledger");
    ledger.style.setProperty("--n", cols);
    ledger.style.setProperty("--answers-w", `calc(${cols} * var(--ans-col) + ${cols - 1} * 12px)`);
    renderRunMeta();

    if (!state.questions.length) {
        ledger.innerHTML = `<div class="empty"><p>No questions yet.</p><wa-button size="s" appearance="outlined" data-add="boolean"><wa-icon slot="start" name="plus"></wa-icon>Add a yes / no question</wa-button></div>`;
        return;
    }
    const header = state.compareRuns && !state.busy
        ? `<div class="cols" role="presentation"><span>Question</span><div class="answers">${runs.map((r) => { const c = r.ok ? estimateCost(r.result) : null; return `<span title="${esc(runModel(r))}">${esc(runModel(r))}${r.ok && r.result.usage ? `<small>${fmtInt(r.result.usage.inputTokens)} tok${c ? ` · ≈${formatUsd(c.usd)}` : ""}</small>` : ""}</span>`; }).join("")}</div><span></span></div>`
        : "";
    ledger.innerHTML = header + state.questions.map((q, i) => {
        const entries = runs.map((r) => answerFor(r, q));
        const cells = state.busy ? Array.from({ length: state.busy }, skeletonCell).join("") : (runs.length ? runs.map((r, k) => answerCell(entries[k], r)).join("") : answerCell(null));
        const open = state.open.has(q.name);
        const problems = questionProblems(q, l, state.questions.slice(0, i));
        const differs = !!state.compareRuns && !state.busy && modelsDisagree(q, runs);
        const detail = open
            ? `<div class="row-detail">${runs.length && !state.busy ? runs.map((r, k) => distribution(q, entries[k], r)).join("") : definition(q)}</div>`
            : "";
        return `<div class="row" role="listitem" data-i="${i}" ${open ? "data-open" : ""} ${differs ? "data-differs" : ""}>
            <div class="row-line">
                <button class="row-main" data-act="toggle" aria-expanded="${open}">
                    <wa-icon class="kind" name="${KIND_ICON[q.kind]}" label="${KIND_LABEL[q.kind]}"></wa-icon>
                    <span class="q-text"><span class="q-name">${esc(q.name)}${differs ? ` <span class="differs">models differ</span>` : ""}${problems.length ? ` <span style="color:var(--warn-text)" title="${esc(problems.join(" "))}">· needs attention</span>` : ""}</span>
                        <span class="q-instr">${esc(q.instructions) || `<span class="quiet">No question text</span>`}</span></span>
                    <div class="answers">${cells}</div>
                </button>
                <div class="tools">
                    <wa-button size="s" appearance="plain" data-act="edit" data-i="${i}" title="Edit question"><wa-icon name="pen" label="Edit ${esc(q.name)}"></wa-icon></wa-button>
                    <wa-dropdown placement="bottom-end" data-i="${i}" class="row-menu">
                        <wa-button slot="trigger" size="s" appearance="plain" title="More"><wa-icon name="ellipsis-vertical" label="More actions"></wa-icon></wa-button>
                        <wa-dropdown-item value="dup"><wa-icon slot="icon" name="clone"></wa-icon>Duplicate</wa-dropdown-item>
                        <wa-dropdown-item value="up" ${i === 0 ? "disabled" : ""}><wa-icon slot="icon" name="arrow-up"></wa-icon>Move up</wa-dropdown-item>
                        <wa-dropdown-item value="down" ${i === state.questions.length - 1 ? "disabled" : ""}><wa-icon slot="icon" name="arrow-down"></wa-icon>Move down</wa-dropdown-item>
                        <wa-divider></wa-divider>
                        <wa-dropdown-item value="rm" variant="danger"><wa-icon slot="icon" name="trash"></wa-icon>Delete</wa-dropdown-item>
                    </wa-dropdown>
                </div>
            </div>
            ${detail}
        </div>`;
    }).join("");
}

function renderRunMeta() {
    const el = $("#runMeta");
    if (state.busy) { el.textContent = state.busy > 1 ? `Asking ${state.busy} models…` : `Asking ${effectiveModel() || "the runtime default"}…`; return; }
    if (state.compareRuns) {
        const runs = state.compareRuns;
        const asked = state.questions.filter((q) => runs.some((r) => answerFor(r, q)?.a));
        const split = asked.filter((q) => modelsDisagree(q, runs)).length;
        const agree = split ? `<span>Agree on <b>${asked.length - split}</b> of ${asked.length} · <span class="differs">${split} differ</span></span>` : `<span>Agree on all ${asked.length}</span>`;
        el.innerHTML = `<span>Compared <b>${runs.length}</b> models</span>${asked.length ? agree : ""}<button type="button" class="usage-link" data-raw title="The raw response from each model">Raw responses<wa-icon name="code"></wa-icon></button><wa-button size="xs" appearance="plain" id="exitCompare"><wa-icon slot="start" name="xmark"></wa-icon>Clear</wa-button>`;
        return;
    }
    const r = state.lastRun;
    if (!r) { el.textContent = "Not asked yet. Press Ask or ⌘↵."; return; }
    const bits = [];
    if (r.ok) {
        bits.push(`<b>${esc(r.result.model)}</b>`, `<span>${r.result.latencyMs.toLocaleString()} ms</span>`);
        if (r.result.usage) {
            const u = usageOf(r.result);
            const cost = estimateCost(r.result);
            bits.push(`<button type="button" class="usage-link" data-usage title="Token breakdown and cost">${u.input.toLocaleString()} in · ${u.output.toLocaleString()} out${cost ? ` · ≈${formatUsd(cost.usd)}` : ""}<wa-icon name="chart-simple"></wa-icon></button>`);
        }
    } else bits.push(`<span>Failed after ${r.wallMs} ms</span>`);
    if (r.backend) bits.push(`<span>${r.backend === "app" ? "app runtime" : "CLI runtime"}</span>`);
    if (r.origin === "agent") bits.push(`<span>asked by the agent</span>`);
    bits.push(`<button type="button" class="usage-link" data-raw title="The raw response">Raw response<wa-icon name="code"></wa-icon></button>`);
    el.innerHTML = bits.join("");
}

// ---------- usage stats ----------
const MODEL_TONES = ["var(--brand-fill)", "var(--purple)", "var(--yes-fill)", "var(--wa-color-warning-fill-loud)"];
const fmtInt = (n) => Math.round(n).toLocaleString();
const median = (xs) => { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
let chartMetric = "tokens";

function lastRunStats() {
    const r = state.lastRun;
    if (!r?.ok || !r.result.usage) return `<p class="quiet">Ask a question to see its token breakdown.</p>`;
    const u = usageOf(r.result);
    const cost = estimateCost(r.result);
    const nq = r.request.questions?.length || 1;
    const row = (k, v, hint = "") => `<dt>${k}</dt><dd>${v}${hint ? `<span class="hint">${hint}</span>` : ""}</dd>`;
    return `<dl class="usage-dl">
        ${row("Model", `<code>${esc(r.result.model)}</code>`, r.result.upstreamModel ? `runs on ${esc(r.result.upstreamModel)}` : "")}
        ${row("Input", fmtInt(u.input), `${fmtInt(u.input / nq)} per question · ${nq} question${nq === 1 ? "" : "s"}`)}
        ${row("Cached input", fmtInt(u.cached))}
        ${row("Cache write", fmtInt(u.cacheWrite))}
        ${row("Output", fmtInt(u.output), u.output ? "" : "answers are read from probabilities, nothing is generated")}
        ${row("Reasoning", fmtInt(u.reasoning))}
        ${row("Latency", `${fmtInt(r.result.latencyMs)} ms`)}
        ${row("Est. cost", cost ? `≈${formatUsd(cost.usd)}` : "—", cost ? `${cost.credits.toFixed(4)} AI credits at ${esc(cost.basis)} rates${cost.longContext ? " (long context)" : ""}` : "no published rate for this model")}
    </dl>`;
}

function renderStats() {
    $("#lastRunStats").innerHTML = lastRunStats();
    const runs = history.filter((h) => h.ok && h.result?.usage).slice().reverse().slice(-40);
    const models = [...new Set(runs.map((r) => r.result.model))];
    const tone = (m) => MODEL_TONES[models.indexOf(m) % MODEL_TONES.length];

    const costs = runs.map((r) => estimateCost(r.result));
    const tokens = runs.reduce((a, r) => a + usageOf(r.result).input + usageOf(r.result).output, 0);
    const priced = costs.filter(Boolean);
    const spend = priced.reduce((a, c) => a + c.usd, 0);
    $("#statTotals").innerHTML = runs.length ? `
        <div><span>Runs</span><b>${runs.length}</b></div>
        <div><span>Tokens</span><b>${fmtInt(tokens)}</b></div>
        <div><span>Est. spend</span><b>≈${formatUsd(spend)}</b>${priced.length < runs.length ? `<small>${runs.length - priced.length} unpriced</small>` : ""}</div>
        <div><span>Median latency</span><b>${fmtInt(median(runs.map((r) => r.result.latencyMs)))} ms</b></div>` : "";

    if (!runs.length) {
        $("#chart").innerHTML = `<p class="quiet">No successful runs in history yet.</p>`;
    } else {
        const value = (r, i) => chartMetric === "tokens" ? usageOf(r.result).input + usageOf(r.result).output
            : chartMetric === "cost" ? (costs[i]?.usd ?? 0) : r.result.latencyMs;
        const label = (v) => chartMetric === "tokens" ? `${fmtInt(v)} tokens` : chartMetric === "cost" ? (v ? `≈${formatUsd(v)}` : "unpriced") : `${fmtInt(v)} ms`;
        const vals = runs.map(value);
        const max = Math.max(...vals, chartMetric === "cost" ? 1e-9 : 1);
        const bars = runs.map((r, i) => {
            const u = usageOf(r.result);
            const h = (vals[i] / max) * 100;
            const cachedShare = chartMetric === "tokens" && vals[i] ? (u.cached / vals[i]) * 100 : 0;
            const when = new Date(r.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
            const tip = `${r.result.model} · ${when}\n${label(vals[i])} · ${u.input} in / ${u.output} out · ${r.result.latencyMs} ms · ${r.request.questions?.length ?? 0} questions`;
            const missing = chartMetric === "cost" && !costs[i];
            return `<div class="bar${missing ? " missing" : ""}" title="${esc(tip)}" style="--h:${missing ? 100 : Math.max(h, 1.5)}%;--tone:${tone(r.result.model)};--cached:${cachedShare}%"></div>`;
        }).join("");
        $("#chart").innerHTML = `
            <div class="chart" role="img" aria-label="${esc(`${chartMetric} for the last ${runs.length} runs, max ${label(max)}`)}">
                <div class="axis"><span>${label(max)}</span><span>0</span></div>
                <div class="bars">${bars}</div>
            </div>
            <div class="legend">${models.map((m) => `<span><i style="--tone:${tone(m)}"></i>${esc(m)}</span>`).join("")}${chartMetric === "tokens" && runs.some((r) => usageOf(r.result).cached) ? `<span><i class="cached-key"></i>cached</span>` : ""}${chartMetric === "cost" && priced.length < runs.length ? `<span><i class="missing-key"></i>no published rate</span>` : ""}<span class="span-note">oldest → newest</span></div>`;
    }

    const byModel = models.map((m) => {
        const rs = runs.map((r, i) => ({ r, c: costs[i] })).filter((x) => x.r.result.model === m);
        const us = rs.map((x) => usageOf(x.r.result));
        const avgIn = us.reduce((a, u) => a + u.input, 0) / rs.length;
        const avgOut = us.reduce((a, u) => a + u.output, 0) / rs.length;
        const avgQ = rs.reduce((a, x) => a + (x.r.request.questions?.length || 1), 0) / rs.length;
        const pricedRs = rs.filter((x) => x.c);
        const per = pricedRs.length ? pricedRs.reduce((a, x) => a + x.c.usd, 0) / pricedRs.length : null;
        return `<tr><th scope="row"><i style="--tone:${tone(m)}"></i><code>${esc(m)}</code></th><td>${rs.length}</td><td>${fmtInt(avgIn)}</td><td>${fmtInt(avgIn / avgQ)}</td><td>${fmtInt(avgOut)}</td><td>${fmtInt(median(rs.map((x) => x.r.result.latencyMs)))} ms</td><td>${per == null ? "—" : `≈${formatUsd(per)}`}</td><td>${per == null ? "—" : `≈${formatUsd(per * 1000)}`}</td></tr>`;
    }).join("");
    $("#byModel").innerHTML = models.length ? `<div class="table-wrap"><table class="by-model">
        <thead><tr><th scope="col">Model</th><th scope="col">Runs</th><th scope="col">Avg in</th><th scope="col" title="Input tokens per question">In / q</th><th scope="col">Out</th><th scope="col">p50</th><th scope="col">Per run</th><th scope="col">Per 1k</th></tr></thead>
        <tbody>${byModel}</tbody></table></div>` : "";

    const luna = rateFor("gpt-6-luna");
    const rate = (v) => `$${v.toFixed(Math.round(v * 100) === v * 100 ? 2 : 3)}`;
    $("#statsNote").innerHTML = `Costs are estimates. GitHub doesn't publish rates for decision models, so <code>gpt-6-luna-decisions</code> is priced at the GPT-6 Luna rates it runs on: ${rate(luna.input)} input, ${rate(luna.cached)} cached, ${rate(luna.cacheWrite)} cache write and ${rate(luna.output)} output per 1M tokens (1 AI credit = $0.01). <code>microsoft-decision-1-1</code> has no published rate. Source: <a href="${PRICING_SOURCE}" target="_blank" rel="noreferrer">Models and pricing</a>, checked ${PRICING_AS_OF}.`;
}

async function openStats() {
    await loadHistory();
    renderStats();
    $("#statsDrawer").open = true;
}

// ---------- edit dialog ----------
let editing = { index: -1, draft: null };

function openEditor(index, draft) {
    editing = { index, draft: clone(draft) };
    $("#editDlg").label = index < 0 ? "New question" : "Edit question";
    $("#eDelete").style.display = index < 0 ? "none" : "";
    $("#eKind").value = draft.kind;
    $("#eInstr").value = draft.instructions ?? "";
    $("#eName").value = draft.name ?? "";
    $("#eError").textContent = "";
    renderEditorBody();
    $("#editDlg").open = true;
    setTimeout(() => $("#eInstr").focus(), 60);
}

function renderEditorBody() {
    const q = editing.draft;
    const l = limits();
    let html;
    if (q.kind === "boolean") {
        html = `<div class="pair">
            <wa-input size="s" label="Answer yes when" data-f="whenTrue" value="${esc(q.whenTrue)}" placeholder="Optional"></wa-input>
            <wa-input size="s" label="Answer no when" data-f="whenFalse" value="${esc(q.whenFalse)}" placeholder="Optional"></wa-input></div>`;
    } else {
        const isChoice = q.kind === "choice";
        const list = isChoice ? q.options : q.levels;
        const min = isChoice ? l.minOptions : l.minLevels;
        const max = isChoice ? l.maxOptions : l.maxLevels;
        html = `<div class="items-head"><span>${isChoice ? "Options" : "Levels, lowest first"}</span><span class="quiet">${list.length} of ${min}–${max}</span></div>
            <div class="items">${list.map((it, j) => `<div class="item">
                <wa-input size="s" data-j="${j}" data-f="${isChoice ? "value" : "label"}" value="${esc(isChoice ? it.value : it.label)}" placeholder="${isChoice ? "value" : "label"}" aria-label="${isChoice ? "Option value" : "Level label"} ${j + 1}" spellcheck="false"></wa-input>
                <wa-input size="s" data-j="${j}" data-f="description" value="${esc(it.description)}" placeholder="When this ${isChoice ? "option" : "level"} applies" aria-label="Description ${j + 1}"></wa-input>
                <wa-button size="s" appearance="plain" data-rm="${j}" ${list.length <= min ? "disabled" : ""} title="Remove"><wa-icon name="xmark" label="Remove"></wa-icon></wa-button>
            </div>`).join("")}</div>
            <wa-button class="add-item" size="s" appearance="outlined" data-additem ${list.length >= max ? "disabled" : ""}><wa-icon slot="start" name="plus"></wa-icon>Add ${isChoice ? "option" : "level"}</wa-button>
            ${isChoice ? "" : `<div class="quiet" style="margin-top:6px">A level's position, starting at 0, is its numeric score.</div>`}`;
    }
    $("#eBody").innerHTML = html;
}

function saveEditor() {
    const q = editing.draft;
    q.instructions = $("#eInstr").value;
    q.name = $("#eName").value.trim();
    const others = state.questions.filter((_, i) => i !== editing.index);
    const problems = questionProblems(q, limits(), others);
    if (problems.length) { $("#eError").textContent = problems[0]; return; }
    const prevName = editing.index >= 0 ? state.questions[editing.index].name : null;
    if (editing.index < 0) state.questions.push(q);
    else state.questions[editing.index] = q;
    if (prevName && state.open.has(prevName)) { state.open.delete(prevName); state.open.add(q.name); }
    $("#editDlg").open = false;
    markEdited();
    renderLedger();
    renderCode();
}

// ---------- code ----------
function shellQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function cliSnippet(req) {
    const qs = req.questions.filter((q) => q.kind !== "score");
    if (!qs.length) return "# The CLI --decision flag supports boolean and choice questions only.\n# Use the SDK (decisions.ask) for score questions.";
    const lines = [];
    const ctx = req.context.kind === "json" ? JSON.stringify(req.context.value) : req.context.text;
    if (req.questions.length > 1) lines.push(`# The CLI asks one question per call: ${qs.length} call(s)${qs.length < req.questions.length ? ", score questions skipped" : ""}.`);
    lines.push(`export COPILOT_CLI_ENABLED_FEATURE_FLAGS=DECISIONS_API`, `CONTEXT=${shellQuote(ctx)}`, "");
    for (const q of qs) {
        const parts = [`printf '%s' "$CONTEXT" | copilot -p ${shellQuote(q.instructions)} --decision ${q.kind}`];
        if (q.kind === "choice") for (const o of q.options) parts.push(`--choice ${shellQuote(o.value)}`);
        if (req.model) parts.push(`--model ${shellQuote(req.model)}`);
        parts.push("--output-format json");
        lines.push(`# ${q.name}`, parts.join(" \\\n    "), "");
    }
    return lines.join("\n");
}

function sdkSnippet(req) {
    return `import { CopilotClient } from "@microsoft/copilot-sdk";

const client = new CopilotClient();
await client.start();

// Decision models are listed separately from chat models
const models = await client.decisions.listModels();

const result = await client.decisions.ask(${JSON.stringify({ ...req, purpose: "my-feature" }, null, 2)});

for (const a of result.answers) console.log(a.name, a);
// result.byName.${req.questions[0]?.name ?? "q"} gives one answer by name

// Shortcut for a single yes/no question:
// const { yes, probability } = await client.decisions.yesNo("Is this a bug?", "…context…");`;
}

function renderCode() {
    const req = buildRequest();
    let text;
    if (state.codeTab === "json") text = JSON.stringify(req, null, 2);
    else if (state.codeTab === "sdk") text = sdkSnippet(req);
    else if (state.codeTab === "cli") text = cliSnippet(req);
    else {
        const src = state.compareRuns ?? state.lastRun;
        text = src ? JSON.stringify(Array.isArray(src) ? src.map((r) => (r.ok ? r.result : r.error)) : src.ok ? src.result : src.error, null, 2) : "// Ask first to see the raw result.";
    }
    $("#code").textContent = text;
}

// ---------- running ----------
function preflight() {
    const w = warnings();
    if (!w.length) return true;
    setNotice({ variant: "warning", title: w.length === 1 ? "Fix this before asking" : `Fix ${w.length} things before asking`, body: `<ul>${w.slice(0, 4).map((x) => `<li>${esc(x)}</li>`).join("")}${w.length > 4 ? `<li>…and ${w.length - 4} more</li>` : ""}</ul>` });
    $("#tabs").active = w.some((x) => x.includes("Context tab")) && w.length === 1 ? "context" : "questions";
    return false;
}

function updateCompare() {
    const btn = $("#compare");
    btn.disabled = !!state.busy || state.models.length < 2;
    btn.title = state.models.length < 2 ? "Needs at least two decision models" : `Ask all ${state.models.length} models and show their answers side by side`;
}

function setBusy(n) {
    state.busy = n;
    $("#run").loading = !!n;
    updateCompare();
    renderLedger();
}

const ERROR_HINTS = {
    notEnabled: "The decisions feature is off in this runtime (DECISIONS_API flag).",
    noModel: "Unknown model id, not entitled, or rejected. Pick the runtime default or refresh models in Settings.",
    unauthenticated: "No signed-in account, or the credential was rejected.",
    invalidRequest: "The request breaks a rule.",
    tooLarge: "Over the model's size limit. Shorten the context or ask fewer questions.",
    rateLimited: "Rate limited. Wait and retry.",
    timeout: "The deadline passed. Raise the timeout in Settings.",
    overloaded: "Too many concurrent decision requests on this connection.",
    unavailable: "The backend is unreachable or failed.",
};

function noticeForError(err) {
    const v = err.violations?.length ? `<ul>${err.violations.map((x) => `<li><code>${esc(x.path)}</code>: ${esc(x.rule)}${x.actual != null ? ` (${x.actual} > ${x.limit})` : ""}</li>`).join("")}</ul>` : "";
    const meta = [err.statusCode && `HTTP ${err.statusCode}`, err.retryAfterMs && `retry after ${Math.ceil(err.retryAfterMs / 1000)} s`].filter(Boolean).join(" · ");
    setNotice({ variant: "danger", title: `${err.kind}${meta ? ` · ${meta}` : ""}`, body: `${esc(err.message)}${v}${ERROR_HINTS[err.kind] ? `<div class="quiet">${esc(ERROR_HINTS[err.kind])}</div>` : ""}` });
}

function showRun(run) {
    state.lastRun = run;
    state.compareRuns = null;
    $("#tabs").active = "questions";
    if (run.ok) clearNotice(); else noticeForError(run.error);
    renderLedger();
    renderCode();
}

async function run() {
    if (state.busy || !preflight()) return;
    clearNotice();
    setBusy(1);
    try {
        const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request: buildRequest() }) }).then((r) => r.json());
        if (res.error && !res.request) throw new Error(res.error);
        state.busy = 0;
        showRun(res);
    } catch (e) {
        noticeForError({ kind: "client", message: e.message });
    } finally {
        setBusy(0);
        $("#run").loading = false;
        refreshHistory();
    }
}

async function compare() {
    if (state.busy || !preflight()) return;
    const models = state.models.map((m) => m.id);
    if (!models.length) return toast("No models to compare", "warning");
    clearNotice();
    setBusy(models.length);
    try {
        const req = buildRequest();
        delete req.model;
        const runs = await fetch("/api/compare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request: req, models }) }).then((r) => r.json());
        if (!Array.isArray(runs)) throw new Error(runs.error ?? "Compare failed");
        state.compareRuns = runs;
        $("#tabs").active = "questions";
        const failed = runs.filter((r) => !r.ok);
        if (failed.length) setNotice({ variant: "warning", title: `${failed.length} of ${runs.length} models failed`, body: failed.map((r) => `<div><code>${esc(runModel(r))}</code>: ${esc(r.error.message)}</div>`).join("") });
    } catch (e) {
        noticeForError({ kind: "client", message: e.message });
    } finally {
        setBusy(0);
        renderCode();
        refreshHistory();
    }
}

// ---------- history ----------
let history = [];
async function loadHistory() {
    try { history = await fetch("/api/history").then((r) => r.json()); } catch { history = []; }
    $("#history").innerHTML = history.map((h, i) => {
        const t = new Date(h.at);
        const qs = (h.request.questions ?? []).map((q) => q.name).join(", ");
        const status = h.ok ? `<wa-badge variant="success" appearance="outlined">${h.result.latencyMs} ms</wa-badge>` : `<wa-badge variant="danger" appearance="outlined">${esc(h.error.kind)}</wa-badge>`;
        return `<li><button data-h="${i}"><span class="t">${t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            <span class="s"><b>${esc(h.ok ? h.result.model : h.request.model ?? "default")}</b><span>${esc(qs)}${h.origin !== "ui" ? ` · ${esc(h.origin)}` : ""}${h.ok && h.result.usage ? ` · ${fmtInt(h.result.usage.inputTokens)} tokens` : ""}</span></span>${status}</button></li>`;
    }).join("") || `<li class="empty">No runs yet.</li>`;
}

async function refreshHistory() {
    await loadHistory();
    if ($("#statsDrawer").open) renderStats();
}

// ---------- events ----------
function bind() {
    document.addEventListener("click", (e) => {
        const nav = e.target.closest("[data-sample]");
        if (nav) {
            const id = nav.dataset.sample;
            if (id === "__blank") setScenario({ context: { kind: "text", text: "" }, questions: [] }, "blank");
            else setScenario({ ...SAMPLES.find((s) => s.id === id), sample: id });
            $("#navDrawer").open = false;
            return;
        }
        const add = e.target.closest("[data-add]");
        if (add) openEditor(-1, blankQuestion(add.dataset.add));
    });

    $("#navToggle").addEventListener("click", () => { $("#navDrawer").open = true; });

    $("#model").addEventListener("change", (e) => {
        const v = e.target.value;
        if (v === CUSTOM_PICK) return;
        state.model = v === DEFAULT_PICK ? "" : v;
        if (state.customModel) { state.customModel = ""; $("#customModel").value = ""; renderModels(); }
        renderModelInfo(); renderLedger(); renderCode();
    });

    $("#openSettings").addEventListener("click", () => { $("#settingsDlg").open = true; });
    $("#openCode").addEventListener("click", () => { renderCode(); $("#codeDrawer").open = true; });
    $("#openHistory").addEventListener("click", () => { loadHistory(); $("#historyDrawer").open = true; });
    $("#openStats").addEventListener("click", openStats);
    $("#chartMetric").addEventListener("change", (e) => { chartMetric = e.target.value; renderStats(); });
    $("#refreshModels").addEventListener("click", () => loadModels(true));
    $("#timeout").addEventListener("change", (e) => { state.timeoutMs = e.target.value === "default" ? null : Number(e.target.value); renderCode(); });
    $("#customModel").addEventListener("input", (e) => { state.customModel = e.target.value.trim(); renderModels(); renderLedger(); renderCode(); });
    $("#customModel").addEventListener("wa-clear", () => { state.customModel = ""; renderModels(); renderCode(); });

    $("#addMenu").addEventListener("wa-select", (e) => {
        const v = e.detail.item.value ?? "";
        if (v.startsWith("kind:")) openEditor(-1, blankQuestion(v.slice(5)));
        else if (v.startsWith("tpl:")) {
            const t = QUESTION_TEMPLATES[Number(v.slice(4))];
            const base = t.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
            state.questions.push({ ...clone(t.q), name: uniqueName(base) });
            markEdited(); renderLedger(); renderCode();
            toast(`Added “${t.label}”`);
        }
    });

    $("#ctxKind").addEventListener("change", (e) => {
        const kind = e.target.value;
        if (kind === state.ctxKind) return;
        if (kind === "json") {
            try { JSON.parse(state.contextText); } catch { state.contextText = JSON.stringify({ text: state.contextText }, null, 2); }
        } else {
            try { const v = JSON.parse(state.contextText); state.contextText = typeof v?.text === "string" && Object.keys(v).length === 1 ? v.text : JSON.stringify(v, null, 2); } catch { /* keep as is */ }
        }
        state.ctxKind = kind;
        markEdited(); renderContext(); renderCode();
    });
    $("#context").addEventListener("input", (e) => { state.contextText = e.target.value; markEdited(); validateContext(); renderCode(); });

    const ledger = $("#ledger");
    ledger.addEventListener("click", (e) => {
        if (e.target.closest("wa-dropdown")) return;
        const edit = e.target.closest("[data-act=edit]");
        if (edit) { const i = Number(edit.dataset.i); return openEditor(i, state.questions[i]); }
        const toggle = e.target.closest("[data-act=toggle]");
        if (toggle) {
            const q = state.questions[Number(toggle.closest(".row").dataset.i)];
            state.open.has(q.name) ? state.open.delete(q.name) : state.open.add(q.name);
            renderLedger();
        }
    });
    ledger.addEventListener("wa-select", (e) => {
        const i = Number(e.target.closest(".row-menu").dataset.i);
        const q = state.questions[i];
        switch (e.detail.item.value) {
            case "dup": state.questions.splice(i + 1, 0, { ...clone(q), name: uniqueName(q.name) }); break;
            case "up": [state.questions[i - 1], state.questions[i]] = [state.questions[i], state.questions[i - 1]]; break;
            case "down": [state.questions[i + 1], state.questions[i]] = [state.questions[i], state.questions[i + 1]]; break;
            case "rm": state.questions.splice(i, 1); state.open.delete(q.name); toast(`Deleted “${q.name}”`); break;
        }
        markEdited(); renderLedger(); renderCode();
    });

    $("#runMeta").addEventListener("click", (e) => {
        if (e.target.closest("[data-usage]")) return openStats();
        if (e.target.closest("[data-raw]")) {
            state.codeTab = "raw";
            $("#codeTabs").active = "raw";
            renderCode();
            $("#codeDrawer").open = true;
            return;
        }
        if (!e.target.closest("#exitCompare")) return;
        state.compareRuns = null;
        clearNotice(); renderLedger(); renderCode();
    });

    $("#eKind").addEventListener("change", (e) => {
        editing.draft = convertQuestion(editing.draft, e.target.value);
        renderEditorBody();
    });
    $("#eBody").addEventListener("input", (e) => {
        const t = e.target.closest("[data-f]");
        if (!t) return;
        const q = editing.draft;
        if (t.dataset.j !== undefined) (q.kind === "choice" ? q.options : q.levels)[Number(t.dataset.j)][t.dataset.f] = t.value;
        else q[t.dataset.f] = t.value;
    });
    $("#eBody").addEventListener("click", (e) => {
        const q = editing.draft;
        const list = q.kind === "choice" ? q.options : q.levels;
        if (e.target.closest("[data-additem]")) {
            list.push(q.kind === "choice" ? { value: `opt${list.length + 1}`, description: "" } : { label: `Level ${list.length}`, description: "" });
            renderEditorBody();
            $$("#eBody .item")[list.length - 1]?.querySelector("wa-input")?.focus();
        }
        const rm = e.target.closest("[data-rm]");
        if (rm) { list.splice(Number(rm.dataset.rm), 1); renderEditorBody(); }
    });
    $("#eSave").addEventListener("click", saveEditor);
    $("#editForm").addEventListener("submit", (e) => { e.preventDefault(); saveEditor(); });
    $("#eDelete").addEventListener("click", () => {
        const q = state.questions[editing.index];
        state.questions.splice(editing.index, 1);
        state.open.delete(q.name);
        $("#editDlg").open = false;
        markEdited(); renderLedger(); renderCode();
        toast(`Deleted “${q.name}”`);
    });

    $("#run").addEventListener("click", run);
    $("#compare").addEventListener("click", compare);
    document.addEventListener("keydown", (e) => {
        if (!((e.metaKey || e.ctrlKey) && e.key === "Enter")) return;
        e.preventDefault();
        if ($("#editDlg").open) saveEditor();
        else run();
    });

    $("#codeTabs").addEventListener("wa-tab-show", (e) => { state.codeTab = e.detail.name; renderCode(); });

    $("#history").addEventListener("click", (e) => {
        const b = e.target.closest("[data-h]");
        if (!b) return;
        const h = history[Number(b.dataset.h)];
        setScenario({ context: h.request.context, questions: h.request.questions, model: h.request.model ?? "" }, "history");
        showRun(h);
        $("#historyDrawer").open = false;
    });
    $("#clearHistory").addEventListener("click", async () => { await fetch("/api/history", { method: "DELETE" }); loadHistory(); toast("History cleared"); });
}

function connectEvents() {
    const es = new EventSource("/events");
    es.addEventListener("scenario", (e) => {
        const d = JSON.parse(e.data);
        setScenario(d, d.sample ? "sample" : "agent");
    });
    es.addEventListener("pending", () => setBusy(1));
    es.addEventListener("run", (e) => { state.busy = 0; setBusy(0); showRun(JSON.parse(e.data)); refreshHistory(); });
}

// ---------- boot ----------
$("#tplItem").insertAdjacentHTML("beforeend", QUESTION_TEMPLATES.map((t, i) => `<wa-dropdown-item slot="submenu" value="tpl:${i}">${esc(t.label)}</wa-dropdown-item>`).join(""));
bind();
if (SAMPLES.length) setScenario({ ...SAMPLES[0], sample: SAMPLES[0].id });
await loadModels();
const initial = await fetch("/api/state").then((r) => r.json()).catch(() => ({}));
if (initial.scenario) setScenario(initial.scenario, initial.scenario.sample ? "sample" : "agent");
if (initial.run) showRun(initial.run);
connectEvents();
loadHistory();
