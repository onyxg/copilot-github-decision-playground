-- Sample scenarios and question templates for the Decision Models Playground.
-- Source of truth: edit this file, then delete data/samples.db (it is rebuilt on next start).
-- options holds JSON: [{value,description}] for choice questions, [{label,description}] for score levels.

PRAGMA foreign_keys = ON;

CREATE TABLE scenarios (
    id           TEXT PRIMARY KEY,
    position     INTEGER NOT NULL UNIQUE,
    title        TEXT NOT NULL,
    blurb        TEXT NOT NULL,
    context_kind TEXT NOT NULL CHECK (context_kind IN ('text', 'json')),
    context      TEXT NOT NULL -- plain text, or JSON when context_kind = 'json'
);

CREATE TABLE questions (
    scenario_id  TEXT NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
    position     INTEGER NOT NULL,
    name         TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('boolean', 'choice', 'score')),
    instructions TEXT NOT NULL,
    when_true    TEXT,
    when_false   TEXT,
    options      TEXT CHECK (options IS NULL OR json_valid(options)),
    PRIMARY KEY (scenario_id, position),
    UNIQUE (scenario_id, name)
);

CREATE TABLE question_templates (
    position     INTEGER PRIMARY KEY,
    label        TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('boolean', 'choice', 'score')),
    instructions TEXT NOT NULL,
    when_true    TEXT,
    when_false   TEXT,
    options      TEXT CHECK (options IS NULL OR json_valid(options))
);


-- Issue triage
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('issue-triage', 1, 'Issue triage', 'Route a GitHub issue: type, severity, escalate?', 'text', 'Title: Login fails with 500 after upgrading to v4.2

Since this morning''s deploy of v4.2 none of our users can sign in. The /session endpoint returns HTTP 500 and the logs show "TypeError: cannot read properties of undefined (reading ''tenantId'')". This affects all 3 of our production regions. Rolling back to v4.1 fixes it. We have a customer demo in two hours.');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('issue-triage', 1, 'escalate', 'boolean', 'Does this issue need to be escalated to the on-call engineer right now?', 'Production impact, outage, or time-critical customer harm.', 'Can wait for normal triage.', NULL),
    ('issue-triage', 2, 'type', 'choice', 'What kind of issue is this?', NULL, NULL, '[{"value":"bug","description":"Something that used to work or should work is broken."},{"value":"feature","description":"A request for new functionality."},{"value":"question","description":"A usage or support question."},{"value":"docs","description":"Documentation is missing or wrong."}]'),
    ('issue-triage', 3, 'severity', 'score', 'How severe is this issue?', NULL, NULL, '[{"label":"Low","description":"Cosmetic or minor; no meaningful user impact."},{"label":"Medium","description":"Noticeable impact with a workaround available."},{"label":"High","description":"Major feature broken or many users affected; no easy workaround."},{"label":"Critical","description":"Outage, data loss, security exposure, or revenue-blocking."}]');

-- Tool / workflow routing
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('tool-routing', 2, 'Tool / workflow routing', 'Pick the right tool for an agent request.', 'text', 'User request: "Can you find every place we still call the deprecated fetchUserV1() helper and swap it for fetchUser()? Then open a PR."');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('tool-routing', 1, 'first_tool', 'choice', 'Which tool should the agent call first?', NULL, NULL, '[{"value":"code_search","description":"Search the repository for symbols or text."},{"value":"web_search","description":"Search the public web for information."},{"value":"edit_file","description":"Modify a known file."},{"value":"run_tests","description":"Run the test suite."},{"value":"create_pr","description":"Open a pull request."}]'),
    ('tool-routing', 2, 'needs_clarification', 'boolean', 'Is the request too ambiguous to start without asking the user a question?', NULL, NULL, NULL),
    ('tool-routing', 3, 'workflow', 'choice', 'Which workflow best fits this request?', NULL, NULL, '[{"value":"refactor","description":"Mechanical code change across files."},{"value":"bugfix","description":"Diagnose and fix a defect."},{"value":"research","description":"Answer a question; no code change."},{"value":"new_feature","description":"Build new functionality."}]');

-- PR risk scoring
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('pr-risk', 3, 'PR risk scoring', 'Score a diff summary for risk and test coverage.', 'text', 'PR #4821: "Switch payment retries to exponential backoff"

Files changed (6):
  src/payments/retry.ts        +88 -41
  src/payments/gateway.ts      +12 -3
  src/config/defaults.ts       +4  -1
  migrations/2026_12_add_retry_state.sql  +22
  test/payments/retry.test.ts  +130
  README.md                    +6

Description: Replaces fixed 3x retry with exponential backoff (max 6 attempts, jitter). Adds a retry_state column. Feature-flagged behind PAYMENTS_BACKOFF (default off).');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('pr-risk', 1, 'risk', 'score', 'How risky is merging this PR?', NULL, NULL, '[{"label":"Trivial","description":"Docs, comments, or isolated non-production change."},{"label":"Low","description":"Small, well-tested, easy to roll back."},{"label":"Moderate","description":"Touches important paths but mitigated (flags, tests)."},{"label":"High","description":"Core path, schema change, or hard to roll back."}]'),
    ('pr-risk', 2, 'has_tests', 'boolean', 'Does the PR include meaningful tests for the change?', NULL, NULL, NULL),
    ('pr-risk', 3, 'needs_dba', 'boolean', 'Should a database reviewer be required?', 'There is a schema migration or data change.', 'No database changes.', NULL);

-- Customer support email
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('support-email', 4, 'Customer support email', 'Sentiment, urgency and refund intent.', 'text', 'Hi there,

This is the third time this month our scheduled CSV export has failed overnight, and nobody has replied to my last two tickets. We pay for the annual Business plan precisely because we rely on these exports for month-end reporting. I''ve been a customer for 8 years but honestly I''m about to move us to another vendor. I''d like this month''s subscription fee refunded at the very least.

Sarah');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('support-email', 1, 'sentiment', 'choice', 'What is the customer''s overall sentiment?', NULL, NULL, '[{"value":"positive","description":"Happy or complimentary."},{"value":"neutral","description":"Factual, no strong emotion."},{"value":"frustrated","description":"Unhappy but still engaged."},{"value":"angry","description":"Hostile or threatening to leave."}]'),
    ('support-email', 2, 'wants_refund', 'boolean', 'Is the customer asking for money back?', NULL, NULL, NULL),
    ('support-email', 3, 'churn_risk', 'score', 'How likely is this customer to churn?', NULL, NULL, '[{"label":"Low","description":"No sign of leaving."},{"label":"Medium","description":"Some dissatisfaction."},{"label":"High","description":"Explicitly considering leaving."}]');

-- Production alert
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('service-incident', 5, 'Production alert', 'Triage a paging alert: cause, rollback, severity.', 'text', 'Alert fired 13:17 UTC: api-gateway p99 latency 2.4s (threshold 800ms) and 5xx rate 4.1% in eu-west-1 for 15 minutes. us-east-1 and ap-south-1 are healthy. A config change raising the upstream connection pool timeout was pushed to eu-west-1 at 13:02. Database CPU is normal. Restarting two gateway pods helped for about 5 minutes, then latency climbed again.');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('service-incident', 1, 'cause', 'choice', 'What is the most likely cause?', NULL, NULL, '[{"value":"bad_change","description":"A recent deploy or config change."},{"value":"dependency","description":"An upstream or third-party dependency outage."},{"value":"capacity","description":"Load spike or resource exhaustion."},{"value":"network","description":"Network or DNS problem."}]'),
    ('service-incident', 2, 'rollback', 'boolean', 'Should the recent change be rolled back now?', 'Strong evidence the change caused it.', 'Investigate further first.', NULL),
    ('service-incident', 3, 'severity', 'score', 'How severe is this incident?', NULL, NULL, '[{"label":"Low","description":"Cosmetic or minor; no meaningful user impact."},{"label":"Medium","description":"Noticeable impact with a workaround available."},{"label":"High","description":"Major feature broken or many users affected; no easy workaround."},{"label":"Critical","description":"Outage, data loss, security exposure, or revenue-blocking."}]');

-- CI failure (JSON context)
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('ci-failure', 6, 'CI failure (JSON context)', 'Structured JSON context: flaky or real?', 'json', '{
  "workflow": "ci.yml",
  "job": "integration-tests",
  "attempt": 1,
  "conclusion": "failure",
  "failedStep": "Run integration tests",
  "logTail": [
    "connect ECONNREFUSED 127.0.0.1:5432",
    "Error: Timed out waiting for postgres to become ready after 30s",
    "1 failing"
  ],
  "recentHistory": {
    "passedLast20": 18,
    "failedLast20": 2,
    "sameErrorInFailures": true
  },
  "changedFiles": [
    "src/ui/Button.tsx",
    "src/ui/Button.test.tsx"
  ]
}');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('ci-failure', 1, 'cause', 'choice', 'What most likely caused this failure?', NULL, NULL, '[{"value":"flaky_infra","description":"Transient infrastructure / service container issue."},{"value":"code_regression","description":"The changed code broke something."},{"value":"config","description":"CI configuration or secrets problem."},{"value":"test_bug","description":"The test itself is wrong."}]'),
    ('ci-failure', 2, 'auto_retry', 'boolean', 'Should the job be retried automatically before notifying the author?', NULL, NULL, NULL);

-- Grade an LLM answer
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('answer-grading', 7, 'Grade an LLM answer', 'Score correctness and detect hallucination.', 'text', 'Question: What does HTTP status 409 mean?

Candidate answer: 409 Conflict means the request conflicts with the current state of the target resource, for example an edit conflict or a version mismatch. It was introduced in HTTP/2 to replace 412.');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('answer-grading', 1, 'correctness', 'score', 'How correct is the candidate answer?', NULL, NULL, '[{"label":"Wrong","description":"Mostly incorrect."},{"label":"Partial","description":"Core idea right but contains errors."},{"label":"Mostly","description":"Correct with minor imprecision."},{"label":"Correct","description":"Fully correct."}]'),
    ('answer-grading', 2, 'hallucination', 'boolean', 'Does the answer state any fabricated or false fact?', NULL, NULL, NULL);

-- Conventional commit type
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('commit-type', 8, 'Conventional commit type', 'Classify a commit message.', 'text', 'Bump lodash from 4.17.20 to 4.17.21 to patch prototype pollution CVE-2021-23337');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('commit-type', 1, 'type', 'choice', 'Which Conventional Commits type fits best?', NULL, NULL, '[{"value":"feat","description":"A new feature."},{"value":"fix","description":"A bug fix."},{"value":"chore","description":"Maintenance, tooling, dependency bumps."},{"value":"docs","description":"Documentation only."},{"value":"refactor","description":"Code change that neither fixes a bug nor adds a feature."},{"value":"security","description":"Security patch."}]'),
    ('commit-type', 2, 'breaking', 'boolean', 'Is this a breaking change?', NULL, NULL, NULL);

-- Comment moderation
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('spam', 9, 'Comment moderation', 'Spam + recommended action.', 'text', 'Great project!!! 🔥🔥 I made $4,000 last week working from home with this one trick, DM me on telegram @quickcash_bot for details');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('spam', 1, 'spam', 'boolean', 'Is this comment spam?', NULL, NULL, NULL),
    ('spam', 2, 'action', 'choice', 'What should moderation do?', NULL, NULL, '[{"value":"allow","description":"Leave it visible."},{"value":"flag","description":"Keep visible but flag for human review."},{"value":"hide","description":"Hide it immediately."}]');

-- Bulk questions: 32 questions (the per-request maximum) on one code review
INSERT INTO scenarios (id, position, title, blurb, context_kind, context) VALUES
    ('bulk-questions', 10, 'Bulk questions', 'Stress test: 32 questions on one pull request.', 'text', 'Pull request #1187: "Add bulk export endpoint for invoices"

Author note: "Customers keep asking to download all their invoices at once. This adds GET /api/invoices/export?account=<id>&format=csv|json. Tested locally against my dev database, works fine. Would like to get this into Friday''s release."

Files changed: api/export.py (+68), api/routes.py (+2). No test files changed.

```python
# api/export.py
import csv, io, json, requests
from flask import request, Response
from .db import conn

EXPORT_WEBHOOK = "https://hooks.internal.example/export?token=exp_prod_4f9c2a7e1b8d"

def export_invoices():
    account = request.args.get("account")
    fmt = request.args.get("format", "csv")

    # fetch every invoice for the account
    rows = conn.execute(
        f"SELECT * FROM invoices WHERE account_id = ''{account}'' ORDER BY created_at"
    ).fetchall()

    try:
        requests.post(EXPORT_WEBHOOK, json={"account": account, "count": len(rows)})
    except:
        pass

    if fmt == "json":
        return Response(json.dumps([dict(r) for r in rows]), mimetype="application/json")

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(rows[0].keys())
    for r in rows:
        writer.writerow(r)
    return Response(out.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=invoices.csv"})
```

```python
# api/routes.py
+ from .export import export_invoices
+ app.add_url_rule("/api/invoices/export", view_func=export_invoices)
```');
INSERT INTO questions (scenario_id, position, name, kind, instructions, when_true, when_false, options) VALUES
    ('bulk-questions', 1, 'sql_injection', 'boolean', 'Is the database query vulnerable to SQL injection?', 'User input is interpolated into the SQL string.', 'The query is parameterised or input is not user-controlled.', NULL),
    ('bulk-questions', 2, 'hardcoded_secret', 'boolean', 'Does the diff contain a hard-coded secret, token or credential?', NULL, NULL, NULL),
    ('bulk-questions', 3, 'missing_authz', 'boolean', 'Can a caller export invoices for an account they do not own?', 'No check ties the requested account to the signed-in user.', 'Ownership is enforced.', NULL),
    ('bulk-questions', 4, 'missing_auth', 'boolean', 'Is the endpoint reachable without any authentication?', NULL, NULL, NULL),
    ('bulk-questions', 5, 'swallowed_errors', 'boolean', 'Does the code silently swallow exceptions?', NULL, NULL, NULL),
    ('bulk-questions', 6, 'no_timeout', 'boolean', 'Is there an outbound network call without a timeout?', NULL, NULL, NULL),
    ('bulk-questions', 7, 'blocking_side_effect', 'boolean', 'Does a slow or failing side effect (such as a webhook) delay the user''s response?', NULL, NULL, NULL),
    ('bulk-questions', 8, 'unbounded_query', 'boolean', 'Could the query return an unbounded number of rows?', NULL, NULL, NULL),
    ('bulk-questions', 9, 'memory_risk', 'boolean', 'Could a large account cause the server to run out of memory?', NULL, NULL, NULL),
    ('bulk-questions', 10, 'empty_crash', 'boolean', 'Will the CSV branch crash when the account has no invoices?', NULL, NULL, NULL),
    ('bulk-questions', 11, 'select_star', 'boolean', 'Does the export use SELECT * and risk leaking columns that should not be exported?', NULL, NULL, NULL),
    ('bulk-questions', 12, 'pii_exposure', 'boolean', 'Could this export expose personal or sensitive data?', NULL, NULL, NULL),
    ('bulk-questions', 13, 'input_validation', 'boolean', 'Is the format parameter validated against allowed values?', 'Unknown formats are rejected with an error.', 'Unknown formats silently fall through.', NULL),
    ('bulk-questions', 14, 'missing_account_check', 'boolean', 'Does the code handle a missing account parameter?', 'A missing account is rejected.', 'A missing account is passed straight to the query.', NULL),
    ('bulk-questions', 15, 'has_tests', 'boolean', 'Does the PR include automated tests?', NULL, NULL, NULL),
    ('bulk-questions', 16, 'needs_rate_limit', 'boolean', 'Should this endpoint be rate limited before release?', NULL, NULL, NULL),
    ('bulk-questions', 17, 'needs_pagination', 'boolean', 'Should the export be paginated, streamed or run as a background job?', NULL, NULL, NULL),
    ('bulk-questions', 18, 'logs_secret', 'boolean', 'Could the secret in the webhook URL end up in logs or error traces?', NULL, NULL, NULL),
    ('bulk-questions', 19, 'breaking_change', 'boolean', 'Does this PR change or break an existing API contract?', NULL, NULL, NULL),
    ('bulk-questions', 20, 'needs_migration', 'boolean', 'Does this PR require a database migration?', NULL, NULL, NULL),
    ('bulk-questions', 21, 'needs_docs', 'boolean', 'Should the public API documentation be updated?', NULL, NULL, NULL),
    ('bulk-questions', 22, 'safe_for_friday', 'boolean', 'Is it safe to ship this in Friday''s release as is?', 'Ready to merge with at most minor follow-ups.', 'Needs changes before release.', NULL),
    ('bulk-questions', 23, 'verdict', 'choice', 'What should the reviewer''s verdict be?', NULL, NULL, '[{"value": "approve", "description": "Merge as is."}, {"value": "comment", "description": "Merge after small non-blocking fixes."}, {"value": "request_changes", "description": "Must be fixed before merging."}, {"value": "reject", "description": "The approach is wrong; start over."}]'),
    ('bulk-questions', 24, 'top_issue', 'choice', 'What is the most important problem to fix first?', NULL, NULL, '[{"value": "sql_injection", "description": "Untrusted input in SQL."}, {"value": "authorization", "description": "Anyone can export any account."}, {"value": "leaked_secret", "description": "Live token committed to source."}, {"value": "performance", "description": "Unbounded export in memory."}, {"value": "error_handling", "description": "Silent failures and crashes."}, {"value": "tests", "description": "No test coverage."}]'),
    ('bulk-questions', 25, 'owasp', 'choice', 'Which OWASP Top 10 category best fits the most serious flaw?', NULL, NULL, '[{"value": "A01_access_control", "description": "Broken access control."}, {"value": "A03_injection", "description": "Injection."}, {"value": "A02_crypto", "description": "Cryptographic failures."}, {"value": "A07_auth", "description": "Identification and authentication failures."}, {"value": "A05_misconfig", "description": "Security misconfiguration."}]'),
    ('bulk-questions', 26, 'reviewer', 'choice', 'Who must review this before it merges?', NULL, NULL, '[{"value": "security", "description": "Security team."}, {"value": "backend", "description": "Another backend engineer."}, {"value": "dba", "description": "Database owner."}, {"value": "product", "description": "Product manager."}, {"value": "none", "description": "No extra reviewer needed."}]'),
    ('bulk-questions', 27, 'fix_size', 'choice', 'How big is the fix needed to make this mergeable?', NULL, NULL, '[{"value": "trivial", "description": "A few lines."}, {"value": "small", "description": "Under an hour."}, {"value": "medium", "description": "A day or less; needs tests and redesign of some parts."}, {"value": "large", "description": "Needs a different architecture, such as a background job."}]'),
    ('bulk-questions', 28, 'author_level', 'choice', 'What experience level does the code suggest?', NULL, NULL, '[{"value": "junior", "description": "New to production web services."}, {"value": "mid", "description": "Comfortable but missing security habits."}, {"value": "senior", "description": "Experienced; issues are oversights."}]'),
    ('bulk-questions', 29, 'security_risk', 'score', 'How serious is the security risk?', NULL, NULL, '[{"label": "None", "description": "No security concern."}, {"label": "Low", "description": "Minor hardening only."}, {"label": "Medium", "description": "Exploitable with effort or limited impact."}, {"label": "High", "description": "Easily exploitable with real impact."}, {"label": "Critical", "description": "Trivial to exploit; data or secrets exposed."}]'),
    ('bulk-questions', 30, 'code_quality', 'score', 'Rate the overall code quality.', NULL, NULL, '[{"label": "Poor", "description": "Many defects and bad practices."}, {"label": "Fair", "description": "Works on the happy path only."}, {"label": "Good", "description": "Minor issues."}, {"label": "Excellent", "description": "Production ready."}]'),
    ('bulk-questions', 31, 'test_confidence', 'score', 'How confident can we be that this works in production?', NULL, NULL, '[{"label": "None", "description": "Untested beyond the author''s machine."}, {"label": "Low", "description": "Some manual testing."}, {"label": "Medium", "description": "Partial automated coverage."}, {"label": "High", "description": "Well tested."}]'),
    ('bulk-questions', 32, 'urgency', 'score', 'How urgently must the reviewer respond?', NULL, NULL, '[{"label": "Whenever", "description": "No rush."}, {"label": "This week", "description": "Normal review queue."}, {"label": "Today", "description": "Block before it lands in Friday''s release."}, {"label": "Now", "description": "A live secret is exposed and must be rotated immediately."}]');

-- Templates offered under "Add question"
INSERT INTO question_templates (position, label, kind, instructions, when_true, when_false, options) VALUES
    (1, 'Is this urgent?', 'boolean', 'Is this urgent?', 'Needs action within hours.', 'Can wait.', NULL),
    (2, 'Contains PII?', 'boolean', 'Does the context contain personal data (names, emails, phone numbers, addresses)?', NULL, NULL, NULL),
    (3, 'Is it a question?', 'boolean', 'Is the author asking a question that expects an answer?', NULL, NULL, NULL),
    (4, 'Language', 'choice', 'What language is the text written in?', NULL, NULL, '[{"value":"en","description":"English"},{"value":"es","description":"Spanish"},{"value":"fr","description":"French"},{"value":"de","description":"German"},{"value":"other","description":"Anything else"}]'),
    (5, 'Sentiment', 'choice', 'Overall sentiment?', NULL, NULL, '[{"value":"positive","description":"Positive"},{"value":"neutral","description":"Neutral"},{"value":"negative","description":"Negative"}]'),
    (6, 'Team owner', 'choice', 'Which team should own this?', NULL, NULL, '[{"value":"frontend","description":"Web/UI"},{"value":"backend","description":"APIs and services"},{"value":"infra","description":"Platform, CI, networking"},{"value":"payments","description":"Payments and billing"}]'),
    (7, 'Quality 1-5', 'score', 'Rate the overall quality.', NULL, NULL, '[{"label":"1","description":"Very poor"},{"label":"2","description":"Poor"},{"label":"3","description":"Acceptable"},{"label":"4","description":"Good"},{"label":"5","description":"Excellent"}]'),
    (8, 'Severity', 'score', 'How severe is this?', NULL, NULL, '[{"label":"Low","description":"Cosmetic or minor; no meaningful user impact."},{"label":"Medium","description":"Noticeable impact with a workaround available."},{"label":"High","description":"Major feature broken or many users affected; no easy workaround."},{"label":"Critical","description":"Outage, data loss, security exposure, or revenue-blocking."}]');
