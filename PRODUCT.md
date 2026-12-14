# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
The extension's owner (a single engineer) exploring Copilot decision models from inside the GitHub Copilot app. The canvas sits in the app's side panel next to chat, so it is often narrow, and the user moves between chat and the panel while working.

## Product Purpose
A local playground for `decisions.ask`: pick a decision model, load or write a scenario (shared context plus up to 32 boolean, choice and score questions), ask, and read structured answers with probabilities. Success means a scenario can be shaped, asked, and understood in seconds, and the working request can be copied as JSON, SDK or CLI code.

## Positioning
It drives the real decisions API via the user's own Copilot credentials and reports the models and limits the runtime actually returns, rather than a static demo.

## Operating Context
- Rendered as an extension canvas iframe in the Copilot app (light or dark theme supplied by the host via `data-color-mode` and theme tokens).
- Also driven by the agent through canvas actions (`list_models`, `list_samples`, `load_scenario`, `ask`); agent-initiated scenarios and runs stream into the UI over SSE.
- Primary job (confirmed): editor-first: write and tweak questions, ask, read probabilities. Comparing models and browsing samples are secondary.

## Capabilities and Constraints
- Backends: the app runtime when its `DECISIONS_API` flag is on, otherwise a private runtime spawned from the installed `copilot` CLI with the flag enabled.
- Model list and limits come live from `models.list` (`decisionModels`); nothing is hardcoded.
- Question kinds: boolean, choice (2-10 options for current models), score (2-10 ordered levels). Refusals only on models that support them.
- Run history and the built samples database persist under `$COPILOT_HOME/plugin-data/decision-playground/`, outside the install folder.
- All UI assets must be served locally from the extension; no CDN or external network requests from the page.
- UI library (confirmed): Web Awesome, vendored locally.

## Brand Commitments
- Progressive disclosure (confirmed): show only a few items at a time; prefer tabs, icon-triggered config, and dialogs over long stacked sections.

## Evidence on Hand
- Ten authored sample scenarios (including a 32-question bulk stress test) in `data/samples.sql`, loaded into SQLite (`samples.db`); illustrative, not real customer data, and deliberately industry-neutral.
- Model ids and limits only as reported by the runtime at run time.

## Product Principles
1. The question editor and the answer are the product; everything else is one click away.
2. Show real runtime truth (model, backend, limits, latency, tokens), never invented values.
3. Fit the side panel first; widen gracefully.
4. Every request shown can be copied and rerun outside the playground.
