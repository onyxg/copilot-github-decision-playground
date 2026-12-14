# Decision Playground for GitHub Copilot

A hands-on playground for **Copilot decision models**, the new `decisions.ask` API in the [GitHub Copilot CLI and SDK](https://blog.github.com/changelog/2026-12-12-decision-models-in-github-copilot-cli-and-sdk/). It runs as a canvas extension inside the GitHub Copilot app. Pick a model, load a scenario, ask, and see exactly what the model decided and how sure it was.

![Demo: asking the issue triage scenario, comparing two models on 32 questions, then opening the raw responses](docs/demo.webp)

## What is this?

**Decision models** don't write prose. You give them some context and a list of typed questions (yes/no, multiple choice or a score), and they return a structured answer for each one, with the probability behind it. That makes them a good fit for routing, triage, classification and grading, where you want a fast, cheap, machine-readable decision rather than a paragraph.

**Canvas extensions** add interactive panels to the [GitHub Copilot app](https://docs.github.com/en/copilot/how-tos/github-copilot-app/working-with-canvas-extensions). A canvas opens beside your chat, and Copilot can drive it for you: load data, run actions, show results. This repo is one of those extensions. If you haven't used canvas extensions before, start with GitHub's guide: [Working with canvas extensions](https://docs.github.com/en/copilot/how-tos/github-copilot-app/working-with-canvas-extensions).

**Who it's for:** anyone who wants to try decision models before wiring them into a bot, workflow or service. Write a question, see the answer, tune the wording, compare models, then copy the request out as SDK code.

## Install

You need the **GitHub Copilot app**. The playground ships as a Copilot plugin, and this repository is its marketplace.

**From the terminal** (Copilot CLI):

```sh
copilot plugin marketplace add onyxg/copilot-github-decision-playground
copilot plugin install decision-playground@onyxg
```

**From the Copilot app:** open the **Customize** tab, add `onyxg/copilot-github-decision-playground` as a plugin marketplace, then install **decision-playground**. Or just ask Copilot in chat to run the two commands above.

Start a new session afterwards so the canvas loads. To update later, run `copilot plugin update decision-playground@onyxg`; to remove it, `copilot plugin uninstall decision-playground@onyxg`.

There's nothing to `npm install`. The extension uses the Copilot SDK the app already provides, Node's built-in SQLite, and a vendored copy of [Web Awesome](https://webawesome.com), so the page makes no external network requests.

## Open it

In a new session, either:

- run the **`/open-decision-playground`** command, or
- ask *"Open the decision playground"*.

> **Note:** if the app's own runtime doesn't have decision models switched on yet, the playground starts a private runtime from your installed `copilot` CLI with the `DECISIONS_API` feature flag enabled. It uses your existing Copilot sign-in. Set `DECISION_PLAYGROUND_COPILOT_CLI` if the CLI isn't on your `PATH`.

## How to use it

### 1. Ask a scenario

Pick a scenario from the sidebar, choose a model, and press **Ask** (or <kbd>⌘/Ctrl</kbd> + <kbd>Enter</kbd>). The model list comes live from your account; nothing is hardcoded.

Each question gets an answer and a confidence bar. Click a row to see every option's probability. Score questions also show the expected value on the scale (for example `2.76 / 3`). The bar at the bottom shows latency, tokens and estimated cost, and **Raw response** opens the exact JSON the model returned.

![Issue triage answered by gpt-6-luna-decisions, with the severity breakdown expanded](docs/screenshots/01-ask.png)

### 2. Compare models

**Compare models** runs the same scenario against every decision model you have. Answers appear side by side, one column per model. Rows where the models disagree get an orange edge and a **models differ** tag, and the bottom bar shows how many they agree on. **Raw responses** opens each model's full JSON.

![Bulk questions compared across gpt-6-luna-decisions and microsoft-decision-1-1, with three answers that differ](docs/screenshots/02-compare.png)

**Bulk questions** is a stress test: 32 questions (the per-request maximum) about one flawed pull request. On `gpt-6-luna-decisions` all 32 come back in about 1.5 seconds for roughly 5,300 input tokens.

### 3. Write your own questions and context

Use the pencil on any row, or **Add question**, to edit or create a question. Choose yes/no, choice (2 to 10 options) or score (2 to 10 ordered levels), and describe each option. **Add question** also offers templates such as urgency, PII detection, sentiment and severity.

The **Context** tab holds what the model reads. Use **Text** for prose, or **JSON** for structured data like a CI run or an alert payload. **Blank scenario** starts from scratch.

![Editing a choice question with four options](docs/screenshots/03-edit-question.png)

### 4. Watch tokens and cost

The **usage** icon opens a breakdown of the last run and a chart of recent runs by tokens, cost or latency, with a per-model table. Output tokens are usually **0**: decision models read answers from probabilities rather than generating text.

![Usage drawer with last-run breakdown, recent-runs chart and per-model table](docs/screenshots/04-usage.png)

> **About cost:** GitHub doesn't publish separate rates for decision models. `gpt-6-luna-decisions` reports GPT-6 Luna as its upstream model, so the playground estimates cost using [GPT-6 Luna's published rates](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing). A three-question run costs roughly $0.00006. Models without a published rate show as unpriced.

### 5. Copy the request as code

The **code** icon shows the exact request as JSON, SDK code or a CLI command, plus the last result. Paste it into your own project.

![SDK code for the PR risk scoring request](docs/screenshots/05-code.png)

The **history** icon lists recent runs; click one to restore it. The layout also fits the narrow side panel and follows the app's light or dark theme.

## Drive it from chat

The canvas exposes actions Copilot can call, so you can stay in chat and watch the results appear:

| Action | What it does |
| --- | --- |
| `list_models` | List the decision models on your account, with limits |
| `list_samples` | List the built-in scenarios |
| `load_scenario` | Load a sample, or your own context and questions, into the canvas |
| `ask` | Run `decisions.ask` and show the result in the canvas |

Try:

> Load the production alert scenario in the decision playground, add a question asking whether we should page the database team, and ask it.

## Add your own sample scenarios

Samples live in [`data/samples.sql`](plugins/decision-playground/com.github.copilot/extensions/decision-playground/data/samples.sql), a plain SQL file with three tables:

- `scenarios`: id, title, blurb and context (text or JSON)
- `questions`: the questions for each scenario, with options or levels as JSON
- `question_templates`: the templates offered under **Add question**

Edit the file and reopen the canvas. The SQLite database is rebuilt automatically whenever the SQL file is newer.

To hack on it, clone the repo and add your clone as a local marketplace (`copilot plugin marketplace add ./copilot-github-decision-playground`). Local marketplaces load live, so edits take effect in your next session.

## How it works

```
.github/plugin/marketplace.json            marketplace listing for this repo
plugins/decision-playground/
  plugin.json                              plugin manifest
  com.github.copilot/
    commands/open-decision-playground.md   the /open-decision-playground command
    extensions/decision-playground/
      extension.json                       canvas declaration and actions
      extension.mjs                        local HTTP server for the canvas, plus action handlers
      lib/decisions.mjs                    models.list / decisions.ask via the app runtime or a private CLI runtime
      lib/samples.mjs                      loads scenarios from SQLite (node:sqlite)
      lib/history.mjs                      run history
      data/samples.sql                     sample scenarios and question templates
      public/                              the UI: plain ES modules, Web Awesome, no build step
```

Run history and the built samples database live in `~/.copilot/plugin-data/decision-playground/`, so updates never touch them.

Everything runs on your machine. The page only talks to its own local server, and the server only talks to Copilot through the SDK.

## License

[MIT](LICENSE). Bundled third-party code keeps its own license:

- [Web Awesome](https://webawesome.com): MIT, see `plugins/decision-playground/com.github.copilot/extensions/decision-playground/public/vendor/webawesome/LICENSE.md`
- [Font Awesome Free](https://fontawesome.com) icons: CC BY 4.0, see `.../public/vendor/fa/LICENSE.txt`
