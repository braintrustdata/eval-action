import * as core from "@actions/core";

import {
  getEvaluatedCommit,
  publishArtifact,
  upsertComment,
} from "./pull-request";
import { type ExperimentSummary, runEval } from "./braintrust";
import { formatArtifact, type ReportRow } from "./artifact-report";
import { z } from "zod";

const nodeManagers = ["npm", "pnpm"];
const pythonManagers = ["pip", "uv"];
const goManagers = ["go"];
const booleanInput = z.stringbool({ truthy: ["true"], falsy: ["false"] });
// An exact semver version, optionally v-prefixed, or latest (no ranges, other
// tags, or npm specs such as git URLs and file paths).
const btVersionPattern =
  /^(?:latest|v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;

export function parseReportNames(value: string) {
  return [
    ...new Set(
      value
        .split(/[\n,]/)
        .map(name => name.trim())
        .filter(Boolean),
    ),
  ];
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

const paramsSchema = z
  .strictObject({
    api_key: z.string(),
    root: z.string(),
    paths: z.string(),
    runtime: z.enum(["node", "python", "go"]),
    bt_path: z.string().optional(),
    bt_version: z
      .string()
      .regex(
        btVersionPattern,
        "bt_version must be an exact CLI version, such as 0.36.0, or latest",
      )
      .transform(version => version.replace(/^v/, ""))
      .optional(),
    package_manager: z
      .enum(["", ...nodeManagers, ...pythonManagers, ...goManagers])
      .describe("The preferred package manager for the runtime selected")
      .default(""),
    use_proxy: booleanInput,
    terminate_on_failure: booleanInput.default(false),
    fail_on_regression: booleanInput.default(false),
    report_scores: z.string().transform(parseReportNames),
    report_metrics: z.string().transform(parseReportNames),
    comment: booleanInput.default(true),
    pr_artifact: booleanInput.default(false),
  })
  .refine(
    data => {
      if (data.package_manager === "") {
        return true;
      }
      if (data.runtime === "node") {
        return nodeManagers.includes(data.package_manager as any);
      }
      if (data.runtime === "python") {
        return pythonManagers.includes(data.package_manager as any);
      }
      if (data.runtime === "go") {
        return goManagers.includes(data.package_manager as any);
      }
      return false;
    },
    {
      message: "Package manager must match the selected runtime",
      path: ["package_manager"], // This will show the error on the package_manager field
    },
  )
  .refine(data => !(data.bt_path && data.bt_version), {
    message: "Set either bt_path or bt_version, not both",
    path: ["bt_version"],
  });
export type Params = z.infer<typeof paramsSchema>;

const TITLE = "## Braintrust eval report\n";

/**
 * The main function for the action.
 * @returns {Promise<void>} Resolves when the action is complete.
 */
async function main(): Promise<void> {
  const args = paramsSchema.safeParse({
    api_key: core.getInput("api_key"),
    root: core.getInput("root"),
    paths: core.getInput("paths"),
    runtime: core.getInput("runtime"),
    bt_path: core.getInput("bt_path") || undefined,
    bt_version: core.getInput("bt_version") || undefined,
    package_manager: core.getInput("package_manager"),
    use_proxy: core.getInput("use_proxy"),
    terminate_on_failure: core.getInput("terminate_on_failure") || undefined,
    fail_on_regression: core.getInput("fail_on_regression") || undefined,
    report_scores: core.getInput("report_scores"),
    report_metrics: core.getInput("report_metrics"),
    comment: core.getInput("comment") || undefined,
    pr_artifact: core.getInput("pr_artifact") || undefined,
  });
  if (!args.success) {
    throw new Error(
      `Invalid arguments: ${args.error.issues.map(e => e.message).join("\n")}`,
    );
  }

  const comment: Upsert = args.data.comment ? upsertComment : async () => [];
  // Later updates edit this same comment, so its URL doesn't change.
  const [commentUrl = ""] = await comment(`${TITLE}Evals in progress... ⌛`);
  const summaries: ExperimentSummary[] = [];
  let scoreRegressions = 0;
  try {
    await reportEval(args.data, summaries, comment);
  } finally {
    scoreRegressions = setOutputs(summaries, commentUrl);
  }

  if (args.data.fail_on_regression && scoreRegressions > 0) {
    throw new Error(
      `Found ${scoreRegressions} score regression(s). Set fail_on_regression to false to allow regressions.`,
    );
  }
}

type Upsert = typeof upsertComment;

async function reportEval(
  params: Params,
  summaries: ExperimentSummary[],
  upsertComment: Upsert,
) {
  const reportFilters: ReportFilters = {
    scores: params.report_scores,
    metrics: params.report_metrics,
  };
  const tables = () => summaries.map(s => formatSummary(s, reportFilters));
  const evaluatedCommit = params.pr_artifact
    ? await getEvaluatedCommit(params.root)
    : undefined;

  async function publishFinalReport(report: string, failureLogs?: string) {
    if (process.env.GITHUB_STEP_SUMMARY) {
      try {
        await core.summary.addRaw(report, true).write();
      } catch (error) {
        core.warning(`Job summary could not be written: ${error}`);
      }
    }
    if (params.pr_artifact) {
      try {
        const experiments = summaries.map(summary => ({
          ...summary,
          ...reportRows(summary, reportFilters),
        }));
        const links = await publishArtifact(
          formatArtifact(experiments, evaluatedCommit, failureLogs),
          evaluatedCommit,
        );
        if (links.size) {
          const experimentLinks = formatExperimentLinks(summaries);
          return (pullNumber: number) => {
            const url = links.get(pullNumber);
            if (!url) return report;
            const failure = failureLogs
              ? `Evals failed. See the [workflow logs](${failureLogs}) for details.`
              : "";
            return [
              "## Braintrust evals",
              failure,
              `[View full eval report](${url})`,
              experimentLinks
                ? `**Experiments in Braintrust**\n\n${experimentLinks}`
                : "",
            ]
              .filter(Boolean)
              .join("\n\n");
          };
        }
      } catch (error) {
        core.warning(`PR artifact could not be published: ${error}`);
      }
    }
    return report;
  }

  let update: Promise<void> | undefined;
  async function postLiveResults() {
    let count: number;
    do {
      count = summaries.length;
      try {
        const progress = params.pr_artifact
          ? `Evals in progress. Completed experiments: ${count}.`
          : tables().join("\n\n");
        await upsertComment(TITLE + progress);
      } catch (error) {
        core.warning(`Live comment update failed: ${error}`);
      }
    } while (summaries.length > count);
    update = undefined;
  }
  try {
    await runEval(params, summary => {
      summaries.push(summary);
      core.info(formatSummary(summary, reportFilters));
      update ??= postLiveResults();
    });
  } catch (error) {
    await update;
    const logs = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
    const report =
      TITLE +
      [
        `Evals failed. See the [workflow logs](${logs}) for details.`,
        ...tables(),
      ].join("\n\n");
    await upsertComment(await publishFinalReport(report, logs));
    throw error;
  }
  await update;
  const finalReport =
    TITLE + (tables().join("\n\n") || "No experiments to report");
  const finalComment = await publishFinalReport(finalReport);
  try {
    await upsertComment(finalComment);
  } catch (error) {
    core.warning(`Final comment update failed, retrying: ${error}`);
    await upsertComment(finalComment);
  }
}

function formatExperimentLinks(summaries: ExperimentSummary[]) {
  const projectCounts = new Map<string, number>();
  for (const { projectName } of summaries) {
    projectCounts.set(projectName, (projectCounts.get(projectName) ?? 0) + 1);
  }
  return summaries
    .flatMap(({ projectName, experimentName, experimentUrl }) => {
      let url: URL;
      try {
        url = new URL(experimentUrl ?? "");
      } catch {
        return [];
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return [];
      const name =
        projectName && projectCounts.get(projectName) === 1
          ? projectName
          : [projectName, experimentName].filter(Boolean).join(" · ");
      const label = name
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[\\[\]`*_&<>]/g, "\\$&");
      const href = url.href.replaceAll("<", "%3C").replaceAll(">", "%3E");
      return [`- [${label || "Experiment"}](<${href}>)`];
    })
    .join("\n");
}

/** Sets the step outputs and returns the number of score regressions. */
function setOutputs(summaries: ExperimentSummary[], commentUrl: string) {
  // Count every result, not only the ones the report filters select.
  const total = (results: { regressions?: number }[]) =>
    results.reduce((sum, { regressions }) => sum + (regressions ?? 0), 0);
  const scoreRegressions = total(
    summaries.flatMap(s => Object.values(s.scores)),
  );
  core.setOutput("summaries", summaries);
  core.setOutput(
    "experiment_urls",
    summaries.flatMap(s => s.experimentUrl || []),
  );
  core.setOutput("comment_url", commentUrl);
  core.setOutput("score_regressions", scoreRegressions);
  core.setOutput(
    "metric_regressions",
    total(summaries.flatMap(s => Object.values(s.metrics ?? {}))),
  );
  return scoreRegressions;
}

interface ReportFilters {
  scores: string[];
  metrics: string[];
}

export function formatSummary(
  summary: ExperimentSummary,
  reportFilters: Partial<ReportFilters> = {},
) {
  const label = `${summary.projectName} (${summary.experimentName})`;
  const text = summary.experimentUrl
    ? `**[${label}](${summary.experimentUrl})**`
    : `**${label}**`;
  const sections = [text];
  if (summary.comparison?.status === "skipped") {
    // Keep CLI-provided text on one line and render it literally in Markdown.
    const reason = summary.comparison.reason
      ?.replace(/\s+/g, " ")
      .trim()
      .replace(/[!-/:-@[-`{-~]/g, char => `&#${char.charCodeAt(0)};`);
    sections.push(
      reason ? `Comparison skipped. ${reason}` : "Comparison skipped.",
    );
  }
  const { scoreRows, metricRows } = reportRows(summary, reportFilters);
  const table = formatResultsTable(scoreRows, metricRows);
  if (table) sections.push(table);
  return sections.join("\n\n");
}

function reportRows(
  summary: ExperimentSummary,
  reportFilters: Partial<ReportFilters>,
): { scoreRows: ReportRow[]; metricRows: ReportRow[] } {
  const reportScores = reportFilters.scores ?? [];
  const reportMetrics = reportFilters.metrics ?? [];

  const scoreRows = Object.entries(summary.scores ?? {})
    .filter(
      ([name]) => reportScores.length === 0 || reportScores.includes(name),
    )
    .map(([name, scoreSummary]) => {
      let diffText = "";
      if (scoreSummary.diff != null) {
        const diffN = round(scoreSummary.diff * 100, 2);
        diffText =
          " " + (scoreSummary.diff >= 0 ? `(+${diffN}pp)` : `(${diffN}pp)`);
      }

      return {
        name,
        avg: `${round(scoreSummary.score * 100, 1)}%`,
        delta: diffText.trim(),
        scorePercent: scoreSummary.score * 100,
        scoreChange:
          scoreSummary.diff == null
            ? undefined
            : round(scoreSummary.diff * 100, 2),
        baselinePercent:
          scoreSummary.diff == null
            ? undefined
            : (scoreSummary.score - scoreSummary.diff) * 100,
        improvements: scoreSummary.improvements,
        regressions: scoreSummary.regressions,
      };
    });

  const metricRows = Object.entries(summary.metrics ?? {})
    .filter(
      ([name]) => reportMetrics.length === 0 || reportMetrics.includes(name),
    )
    .map(([name, metricSummary]) => {
      let diffText = "";
      if (metricSummary.diff != null) {
        const diffN = round(metricSummary.diff, 2);
        diffText =
          " " +
          (metricSummary.diff >= 0
            ? `(+${diffN}${metricSummary.unit})`
            : `(${diffN}${metricSummary.unit})`);
      }
      return {
        name,
        avg: `${round(metricSummary.metric, 2)}${metricSummary.unit}`,
        delta: diffText.trim(),
        improvements: metricSummary.improvements,
        regressions: metricSummary.regressions,
      };
    });

  return { scoreRows, metricRows };
}

function formatResultsTable(scoreRows: ReportRow[], metricRows: ReportRow[]) {
  if (scoreRows.length === 0 && metricRows.length === 0) {
    return "";
  }

  const columns = ["Name", "Average", "Improvements", "Regressions"];
  const header = columns.join(" | ");
  // Right align the Improvements and Regressions column cells
  const separator = columns
    .map((_, idx) => (idx > 1 ? "---:" : ":---"))
    .join(" | ");
  const sections = [
    formatResultSection("Scores", scoreRows),
    formatResultSection("Metrics", metricRows),
  ].filter(Boolean);

  return `${header}\n${separator}\n${sections.join("\n")}`;
}

function formatResultSection(
  title: "Scores" | "Metrics",
  rowData: ReportRow[],
) {
  if (rowData.length === 0) {
    return "";
  }

  const rows = rowData.map(
    ({ name, avg, delta, improvements, regressions }) =>
      `${capitalize(name)} | ${delta ? `${avg} ${delta}` : avg} | ${
        improvements !== undefined && improvements > 0
          ? `${improvements} 🟢`
          : `-`
      } | ${
        regressions !== undefined && regressions > 0 ? `${regressions} 🔴` : `-`
      }`,
  );

  return `**${title}** | | |\n${rows.join("\n")}`;
}

function round(n: number, decimals: number) {
  return Math.round(n * 10 ** decimals) / 10 ** decimals;
}

export async function run(): Promise<void> {
  try {
    await main();
  } catch (error) {
    core.setFailed(`${error}`);
  }
}
