# Decision Playground for GitHub Copilot

An explorer canvas for **Copilot decision models**, the new `decisions.ask` API in the [GitHub Copilot CLI and SDK](https://blog.github.com/changelog/2026-12-12-decision-models-in-github-copilot-cli-and-sdk/).

Decision models don't write prose. You give them some context and a list of typed questions (yes/no, multiple choice or a score), and they return a structured answer for each one, with the probability behind it. That makes them a good fit for routing, triage, classification and grading, where you want a fast, cheap, machine-readable decision rather than a paragraph.

This playground runs inside the GitHub Copilot app's side panel. Pick a model, load a scenario, tweak the questions and press **Ask**.

![Issue triage answered by gpt-6-luna-decisions, with the probability breakdown for one answer expanded](docs/screenshots/01-ask.png)

## What you can do

- **Pick a decision model** from the live list your account has access to. The models and their limits come straight from the runtime; nothing is hardcoded.
- **Start from ten sample scenarios** (issue triage, tool routing, PR risk, support email, production alert, CI failure, LLM grading, commit types, moderation), or start a blank one.
- **Stress-test with Bulk questions**: 32 questions (the per-request maximum) on one pull request review. On `gpt-6-luna-decisions` all 32 come back in about 1.5 seconds for roughly 5,300 input tokens.
- **Ask three kinds of question**: yes/no, choice (2 to 10 options) and score (2 to 10 ordered levels).
- **Give it text or JSON context.**
- **See the full probability distribution** behind every answer, not just the winner.
- **Compare models side by side** on the same scenario.
- **Copy the request** as JSON, SDK code or a CLI command, and rerun it outside the playground.
- **Track tokens and estimated cost** per run, with a chart and per-model breakdown.
- **Browse history** and restore any earlier run.
- **Drive it from chat**: Copilot can load scenarios and ask questions in the canvas for you.

## Install

You need the **GitHub Copilot app** (with extensions and canvases) and the **`copilot` CLI** on your `PATH`.

Clone into your Copilot extensions folder. The folder name must be `decision-playground`:

```sh
git clone https://github.com/onyxg/copilot-github-decision-playground.git ~/.copilot/extensions/decision-playground
```

Then in the Copilot app, reload extensions (or restart the app) and ask:

> Open the decision playground

There's nothing to `npm install`. The extension uses the Copilot SDK the app already provides, Node's built-in SQLite, and a vendored copy of [Web Awesome](https://webawesome.com) so the page makes no external network requests.

> **Note:** if the app's own runtime doesn't have decision models switched on yet, the playground starts a private runtime from your installed `copilot` CLI with the `DECISIONS_API` feature flag enabled. It uses your existing Copilot sign-in. Set `DECISION_PLAYGROUND_COPILOT_CLI` if the CLI isn't on your `PATH`.

## A tour

### 1. Ask a scenario

Pick a scenario from the sidebar and press **Ask** (or <kbd>⌘/Ctrl</kbd> + <kbd>Enter</kbd>). Each question gets an answer and a confidence bar. Click a row to see every option's probability. Score questions also show the expected value on the scale (for example `2.76 / 3`).

The bar at the bottom shows the model, latency, tokens in and out, and estimated cost of the last run. **Raw response** opens the full JSON the model returned.

### 2. Use text or JSON context

Switch to the **Context** tab to edit what the model reads. Choose **Text** for prose, or **JSON** to pass structured data like a CI run, an alert payload or an API response.

![CI failure scenario with structured JSON context](docs/screenshots/02-json-context.png)

### 3. Write your own questions

Use the pencil on any row, or **Add question** under the list, to create or edit a question. Choose the kind, write the instruction, and set the options or levels with a short description for each. The answer key names the result and isn't sent to the model.

**Add question** also has ready-made templates: urgency, PII detection, is-it-a-question, language, sentiment, team owner, a 1 to 5 quality score and severity.

![Editing a choice question with four options](docs/screenshots/03-edit-question.png)

### 4. Compare models

**Compare models**, next to **Ask**, runs the same scenario against every decision model you have. The answers appear side by side in the Questions list, one column per model, with tokens and cost in the header. Rows where the models disagree are marked **models differ**, and the bar at the bottom shows how many questions they agree on. **Raw responses** opens the full JSON from each model.

![Customer support email compared across gpt-6-luna-decisions and microsoft-decision-1-1](docs/screenshots/04-compare.png)

### 5. Copy the request as code

The **code** icon shows the exact request as JSON, SDK code or a CLI command, plus the raw last result. Copy it into your own project.

![SDK code for the PR risk scoring request](docs/screenshots/05-code.png)

### 6. Watch tokens and cost

The **usage** icon, or the token count in the run bar, opens a breakdown of the last run (input, cached, output and reasoning tokens) and a chart of recent runs by tokens, cost or latency, plus a per-model table.

Output tokens are usually **0**: decision models read the answer from probabilities rather than generating text.

![Usage drawer with last-run breakdown, recent-runs chart and per-model table](docs/screenshots/06-usage.png)

> **About cost:** GitHub doesn't publish separate rates for decision models. `gpt-6-luna-decisions` reports its upstream model as GPT-6 Luna, so the playground estimates cost using [GPT-6 Luna's published rates](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing). That's roughly $0.00006 for a three-question run. Models without a published rate show as unpriced.

### 7. History

The **history** icon lists recent runs. Click one to restore its scenario and answers.

![History drawer listing recent runs](docs/screenshots/07-history.png)

### Fits the side panel, light or dark

The layout adapts to the narrow Copilot side panel (the scenario list becomes a drawer) and follows the app's light or dark theme.

<p>
  <img src="docs/screenshots/08-side-panel.png" alt="Playground at side-panel width" width="300">
  <img src="docs/screenshots/09-dark.png" alt="Playground in dark theme" width="520">
</p>

## Drive it from chat

The canvas exposes actions Copilot can call, so you can work in chat and watch the results appear:

| Action | What it does |
| --- | --- |
| `list_models` | List the decision models on your account, with limits |
| `list_samples` | List the built-in scenarios |
| `load_scenario` | Load a sample, or your own context and questions, into the canvas |
| `ask` | Run `decisions.ask` and show the result in the canvas |

Try:

> Load the production alert scenario in the decision playground, add a question asking whether we should page the database team, and ask it.

## Add your own sample scenarios

Samples live in [`data/samples.sql`](data/samples.sql), a plain SQL file with three tables:

- `scenarios`: id, title, blurb and context (text or JSON)
- `questions`: the questions for each scenario, with options or levels as JSON
- `question_templates`: the templates offered under **Add question**

Edit the file and reopen the canvas. The SQLite database (`data/samples.db`) is rebuilt automatically whenever the SQL file is newer.

## How it works

```
extension.json     canvas declaration and actions
extension.mjs      local HTTP server for the canvas, plus action handlers
lib/decisions.mjs  models.list / decisions.ask through the app runtime, or a private CLI runtime
lib/samples.mjs    loads scenarios from SQLite (node:sqlite)
lib/history.mjs    run history in ~/.copilot/extensions/decision-playground/artifacts/
data/samples.sql   sample scenarios and question templates
public/            the UI: plain ES modules, Web Awesome components, no build step
```

Everything runs on your machine. The page only talks to its own local server, and the server only talks to Copilot through the SDK.

## License

[MIT](LICENSE). Bundled third-party code keeps its own license:

- [Web Awesome](https://webawesome.com): MIT, see `public/vendor/webawesome/LICENSE.md`
- [Font Awesome Free](https://fontawesome.com) icons: CC BY 4.0, see `public/vendor/fa/LICENSE.txt`
