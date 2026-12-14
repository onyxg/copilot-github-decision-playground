// Cost estimates for decision-model runs.
//
// GitHub does not publish rates for decision models. A run's result reports the
// model it ran on (`upstreamModel`), so where that model has published per-token
// rates we price the run at them. These are estimates, not billing data.

export const PRICING_SOURCE = "https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing";
export const PRICING_AS_OF = "2026-12-14";
export const USD_PER_CREDIT = 0.01;

// USD per 1M tokens, keyed by upstreamModel.
const RATES = {
    "gpt-6-luna": { label: "GPT-6 Luna", threshold: 272_000, input: 0.10, cached: 0.01, cacheWrite: 0.125, output: 0.50 },
};
const LONG_CONTEXT = {
    "gpt-6-luna": { input: 0.20, cached: 0.02, cacheWrite: 0.25, output: 0.75 },
};

export function rateFor(upstreamModel) {
    return RATES[upstreamModel] ?? null;
}

export function usageOf(result) {
    const u = result?.usage ?? {};
    return {
        input: u.inputTokens ?? 0,
        cached: u.cachedInputTokens ?? 0,
        cacheWrite: u.cacheWriteTokens ?? 0,
        output: u.outputTokens ?? 0,
        reasoning: u.reasoningTokens ?? 0,
    };
}

// inputTokens includes cached and cache-write tokens; reasoning is part of output.
export function estimateCost(result) {
    const base = rateFor(result?.upstreamModel);
    if (!base || !result.usage) return null;
    const u = usageOf(result);
    const r = u.input > base.threshold ? { ...base, ...LONG_CONTEXT[result.upstreamModel] } : base;
    const fresh = Math.max(0, u.input - u.cached - u.cacheWrite);
    const usd = (fresh * r.input + u.cached * r.cached + u.cacheWrite * r.cacheWrite + u.output * r.output) / 1e6;
    return { usd, credits: usd / USD_PER_CREDIT, basis: base.label, longContext: r !== base };
}

export function formatUsd(usd) {
    if (usd === 0) return "$0";
    if (usd < 0.0001) return `$${usd.toFixed(7).replace(/0+$/, "")}`;
    if (usd < 0.01) return `$${usd.toFixed(5).replace(/0+$/, "")}`;
    return `$${usd.toFixed(usd < 1 ? 4 : 2)}`;
}
