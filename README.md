# Braintrust Eval Action

Run [Braintrust evals](https://www.braintrust.dev) in GitHub Actions and post a
live summary comment on the associated pull request.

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
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: actions/setup-node@v4
        with:
          node-version: 22

      - run: npm ci

      - name: Run evals
        uses: braintrustdata/eval-action@v2
        with:
          api_key: ${{ secrets.BRAINTRUST_API_KEY }}
          runtime: node
```

> [!IMPORTANT]
> You must specify `permissions` for the action to leave comments on your PR.
> Without these permissions, you'll see GitHub API errors.

## Inputs

| Input                  | Required | Description                                                                                                                                                 |
| ---------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api_key`              | Yes      | Your [Braintrust API key](https://www.braintrust.dev/app/settings/api-keys).                                                                                |
| `runtime`              | Yes      | The runtime to use: `node`, `python`, or `go`.                                                                                                              |
| `root`                 | No       | Root directory containing your evals. Defaults to `.`.                                                                                                      |
| `paths`                | No       | Paths or glob patterns, relative to `root`, containing evals to run. Defaults to `.`.                                                                       |
| `package_manager`      | No       | `npm` or `pnpm` for Node; `pip` or `uv` for Python; `go` for Go. Can be omitted for the default package manager.                                            |
| `bt_path`              | No       | Absolute path to a compatible `bt` executable, such as the `bt-path` output from `setup-bt`. Defaults to installing the action's pinned CLI.               |
| `use_proxy`            | No       | Set to `true` to use the Braintrust proxy at `https://braintrustproxy.com/v1`, which can cache repetitive LLM calls and speed up evals. Defaults to `true`. |
| `terminate_on_failure` | No       | Set to `true` to stop the eval process when an error occurs. Defaults to `false`.                                                     |
| `report_scores`        | No       | Comma- or newline-separated score names to include in the PR comment. Defaults to all available scores.                                                     |
| `report_metrics`       | No       | Comma- or newline-separated metric names to include in the PR comment. Defaults to all available metrics.                                                  |
| `github_token`         | No       | GitHub token used to create or update PR comments. Defaults to `${{ github.token }}`.                                                                       |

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
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 22

      - name: Setup pnpm
        uses: pnpm/action-setup@v4
        with:
          version: 10

      - name: Install dependencies
        working-directory: my_eval_dir
        run: pnpm install --frozen-lockfile

      - name: Run evals
        uses: braintrustdata/eval-action@v2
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

- uses: braintrustdata/eval-action@<eval-action-sha>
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
contain spaces. If the CLI exits with an error, the step fails and the PR
comment includes completed summaries and a link to the workflow logs.

The action creates or updates a single PR comment with a Braintrust link and a
result table with score and metric sections. To show only selected results, set
`report_scores` and `report_metrics` to their exact names:

```yaml
- uses: braintrustdata/eval-action@v2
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
