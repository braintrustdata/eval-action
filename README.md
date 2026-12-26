# Braintrust Eval Action

Run [Braintrust evals](https://www.braintrust.dev) in GitHub Actions. The action
writes a report to the job summary and can publish it to the associated pull request.

## Quick start

```yaml
name: Braintrust evals

on:
  pull_request:
  push:

permissions:
  contents: read
  pull-requests: write

jobs:
  eval:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v7
        with:
          node-version: 22

      - run: npm ci

      - name: Run evals
        uses: braintrustdata/eval-action@v3
        with:
          api_key: ${{ secrets.BRAINTRUST_API_KEY }}
          runtime: node
```

> [!IMPORTANT]
> PR comments and artifacts require `pull-requests: write`.

## Inputs

| Input                  | Required | Description                                                                                                                                                           |
| ---------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api_key`              | Yes      | Your [Braintrust API key](https://www.braintrust.dev/app/settings/api-keys). Pass it from a repository secret.                                                        |
| `runtime`              | Yes      | The runtime to use: `node`, `python`, or `go`.                                                                                                                        |
| `root`                 | No       | Root directory from which to run evals. Defaults to `.`.                                                                                                              |
| `paths`                | No       | Paths or glob patterns, relative to `root`, containing evals to run. Separate paths with spaces or newlines. Defaults to `.`.                                         |
| `package_manager`      | No       | `npm` or `pnpm` for Node; `pip` or `uv` for Python; `go` for Go. Leave empty to use the runtime's default.                                                            |
| `bt_path`              | No       | Absolute path to a compatible `bt` executable, such as the `bt-path` output from `setup-bt`. Defaults to installing the action's pinned CLI.                          |
| `bt_version`           | No       | Version of the `@braintrust/bt` CLI to install, such as `0.36.0` or `latest`. Defaults to the action's pinned version. Cannot be combined with `bt_path`.             |
| `use_proxy`            | No       | Set to `true` to route LLM calls through the Braintrust proxy at `https://braintrustproxy.com/v1`, which caches repeated calls to speed up evals. Defaults to `true`. |
| `terminate_on_failure` | No       | Set to `true` to stop the eval process when an error occurs. Defaults to `false`.                                                                                     |
| `fail_on_regression`   | No       | Set to `true` to fail the step when any score regresses against its baseline. Metric regressions are ignored. Defaults to `false`.                                    |
| `report_scores`        | No       | Comma- or newline-separated score names to include in the report. Defaults to all available scores.                                                               |
| `report_metrics`       | No       | Comma- or newline-separated metric names to include in the report. Defaults to all available metrics.                                                             |
| `comment`              | No       | Set to `false` to skip the PR comment. The action still writes the report to the job summary. Defaults to `true`.                  |
| `pr_artifact`          | No       | Set to `true` to publish the final report to the PR's Artifacts tab. Defaults to `false`. |
| `github_token`         | No       | GitHub token used to publish PR comments and artifacts. Defaults to `${{ github.token }}`.                                                                              |
| `step_key`             | No       | Identifies the PR comment and determines the PR artifact name. Defaults to a key unique per workflow, job, and step. See [Multiple eval steps](#multiple-eval-steps).       |

## Outputs

| Output               | Description                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `summaries`          | JSON array of the experiment summaries reported by `bt eval`, with every score and metric. `report_*` filters don't apply. |
| `experiment_urls`    | JSON array of the Braintrust experiment URLs.                                                                              |
| `comment_url`        | URL of the PR comment (the first PR's, if the commit is in several). Empty when there's no associated pull request or `comment` is `false`. |
| `score_regressions`  | Total score regressions across all experiments.                                                                            |
| `metric_regressions` | Total metric regressions across all experiments.                                                                           |

The action sets outputs even when `bt eval` fails, using the experiments that
finished. A regression is a test case whose score or metric got worse than in
the baseline experiment.

When `bt eval` emits a structured comparison with status `"success"` or
`"skipped"`, the action includes it in the corresponding `summaries` entry.
A skipped comparison can also include `comparison.reason`, which appears in
the report. Older CLI versions can omit `comparison`.

## Gate on regressions

Set `fail_on_regression: true` to fail the step when any score regresses. The
action still posts the full PR comment and sets its outputs first.

A zero regression count only means no regressions were reported. A skipped
comparison or a missing `comparison` field leaves coverage unconfirmed. If a
gate requires an observed baseline comparison, require at least one summary,
check that each expected summary has `comparison.status == "success"`, and
check for a reported diff on each score or metric the gate uses.

For other gates, use the outputs in a later step. This example allows up to
five score regressions, and fails if Accuracy drops more than 5 percentage
points in any experiment that reports an Accuracy diff:

```yaml
- name: Run evals
  id: evals
  uses: braintrustdata/eval-action@v3
  with:
    api_key: ${{ secrets.BRAINTRUST_API_KEY }}
    runtime: node

- name: Check regressions
  env:
    SUMMARIES: ${{ steps.evals.outputs.summaries }}
    SCORE_REGRESSIONS: ${{ steps.evals.outputs.score_regressions }}
  run: |
    if [ "$SCORE_REGRESSIONS" -gt 5 ]; then
      echo "::error::$SCORE_REGRESSIONS score regressions"
      exit 1
    fi
    echo "$SUMMARIES" |
      jq -e 'all(.[]; (.scores.Accuracy.diff // 0) >= -0.05)'
```

## Full example

```yaml
name: Run pnpm evals

on:
  pull_request:
  push:
    # Uncomment to run only when files in the 'evals' directory change.
    # paths:
    #   - "evals/**"

permissions:
  contents: read
  pull-requests: write

jobs:
  eval:
    name: Run evals
    runs-on: ubuntu-latest

    steps:
      - name: Checkout
        uses: actions/checkout@v7
        with:
          fetch-depth: 0

      - name: Setup Node.js
        uses: actions/setup-node@v7
        with:
          node-version: 22

      - name: Setup pnpm
        uses: pnpm/action-setup@v6
        with:
          version: 10

      - name: Install dependencies
        working-directory: my_eval_dir
        run: pnpm install --frozen-lockfile

      - name: Run evals
        uses: braintrustdata/eval-action@v3
        with:
          api_key: ${{ secrets.BRAINTRUST_API_KEY }}
          runtime: node
          package_manager: pnpm
          root: my_eval_dir
```

For more fully configured workflows, see the `examples` directory:

- [`node with npm`](examples/node/npm.yml)
- [`node with pnpm`](examples/node/pnpm.yml)
- [`python with pip`](examples/python/pip.yml)
- [`python with uv`](examples/python/uv.yml)
- [`go`](examples/go/go.yml)

## Use a checksum-verified CLI

Run [`braintrustdata/setup-bt`](https://github.com/braintrustdata/setup-bt)
before the eval step. Pass its `bt-path` output as `bt_path` to run evals with
the executable it verified.

```yaml
- uses: braintrustdata/setup-bt@<setup-bt-sha>
  id: bt

- uses: braintrustdata/eval-action@v3
  with:
    bt_path: ${{ steps.bt.outputs.bt-path }}
    api_key: ${{ secrets.BRAINTRUST_API_KEY }}
    runtime: node
    paths: evals/
```

## Runtime behavior

The action runs `bt eval --jsonl` from `root`. By default, it installs the
standalone `@braintrust/bt@0.36.0` CLI in a temporary directory. The default
install requires npm on `PATH`, or pnpm if you set `package_manager: pnpm`.
Set `bt_version` to install a different CLI version, for example
`bt_version: 0.37.0`, or `latest` to track the newest release.
Set `bt_path` to use an existing executable and skip this CLI install. The
executable must support the action's `bt eval --jsonl` invocation and the
selected runtime. Install your project's eval dependencies before running the
action.

- **Node:** Install `braintrust` and your TypeScript runner (for example,
  `tsx`) in the eval project. The CLI uses the project's runner to load evals.
- **Python:** Install a compatible Braintrust SDK in the eval environment
  (the examples use `braintrust==0.55.2`). For pip, activate the environment
  or put its Python interpreter on `PATH`. Set `package_manager: uv` to run
  the CLI through `uv run --`, including when `bt_path` is set.
- **Go:** Set `paths` to one Go main package that registers evals with
  `evalrunner.RegisterEval` and calls `evalrunner.Main`. If your workflow
  previously ran a Go program that printed its own summaries, migrate that
  program to the [Go SDK eval runner](https://github.com/braintrustdata/braintrust-sdk-go/tree/main/examples/internal/eval-runner)
  before upgrading the action.

In the `paths` input, separate paths with spaces or newlines. Quote paths that
contain spaces. If the CLI exits with an error, the step fails. The final report
includes completed summaries and a link to the workflow logs.

Set `comment: false` to skip the live PR comment. With comments and artifacts
disabled, the job summary and workflow logs are available without
`pull-requests: write`.

```yaml
- uses: braintrustdata/eval-action@v3
  with:
    api_key: ${{ secrets.BRAINTRUST_API_KEY }}
    runtime: node
    comment: ${{ github.event_name == 'pull_request' }}
```

Set `pr_artifact: true` to publish a visual HTML report to the PR's Artifacts tab.
Open the artifact's preview to compare scores with their baselines and review
improvements and regressions.
When comments are enabled, the final comment links to the artifact and to
each experiment in Braintrust. If publishing fails, the comment includes the
Markdown report.
GitHub.com users can enable the tab in
[Feature preview](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts).
Artifact publishing errors appear as workflow warnings.

```yaml
- uses: braintrustdata/eval-action@v3
  with:
    api_key: ${{ secrets.BRAINTRUST_API_KEY }}
    runtime: node
    comment: false
    pr_artifact: true
```

The report includes Braintrust links and tables for scores and metrics. To show
only selected results, set `report_scores` and `report_metrics` to their exact names.

```yaml
- uses: braintrustdata/eval-action@v3
  with:
    api_key: ${{ secrets.BRAINTRUST_API_KEY }}
    runtime: node
    report_scores: Levenshtein, Factuality
    report_metrics: |
      Duration
      Cost
```

Each input accepts comma- or newline-separated names and filters its category
independently. When an input is omitted or empty, all results in that category
are included. For example:

### Example Braintrust eval report

**[Say Hi Bot (HEAD-1714341466)](https://www.braintrustdata.com/app/braintrustdata.com/p/Say%20Hi%20Bot/experiments/HEAD-1714341466)**

| Name            | Average    | Improvements | Regressions |
| --------------- | ---------- | -----------: | ----------: |
| **Scores**      |            |              |             |
| Levenshtein     | 83% (+3pp) |         8 🟢 |        4 🔴 |
| **Metrics**     |            |              |             |
| Duration        | 1s (0s)    |        16 🟢 |        1 🔴 |

## Multiple eval steps

The default `step_key` combines the workflow, job, and step. The action uses
it to identify the PR comment and takes the first 12 characters of its
SHA-256 hash for the artifact name, such as `Braintrust evals - 78b82795a735`.

Matrix legs share a job and step, so they share the default key and overwrite
each other's PR reports. Set `step_key` per leg to give each leg its own report.

```yaml
strategy:
  matrix:
    runtime: [node, python]
steps:
  - uses: braintrustdata/eval-action@v3
    with:
      api_key: ${{ secrets.BRAINTRUST_API_KEY }}
      runtime: ${{ matrix.runtime }}
      step_key: evals-${{ matrix.runtime }}
```

Steps with the same `step_key` share a PR comment and artifact.
