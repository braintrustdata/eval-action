import * as core from "@actions/core";

import { upsertComment } from "./comment";
import { type ExperimentSummary, runEval } from "./braintrust";
import { z } from "zod";

const nodeManagers = ["npm", "pnpm"];
const pythonManagers = ["pip", "uv"];
const goManagers = ["go"];
const booleanInput = z.stringbool({ truthy: ["true"], falsy: ["false"] });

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
    package_manager: z
      .enum(["", ...nodeManagers, ...pythonManagers, ...goManagers])
      .describe("The preferred package manager for the runtime selected")
      .default(""),
    use_proxy: booleanInput,
    terminate_on_failure: booleanInput.default(false),
    report_scores: z.string().transform(parseReportNames),
    report_metrics: z.string().transform(parseReportNames),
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
  );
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
    package_manager: core.getInput("package_manager"),
    use_proxy: core.getInput("use_proxy"),
    terminate_on_failure: core.getInput("terminate_on_failure") || undefined,
    report_scores: core.getInput("report_scores"),
    report_metrics: core.getInput("report_metrics"),
  });
  if (!args.success) {
    throw new Error(
      `Invalid arguments: ${args.error.issues.map(e => e.message).join("\n")}`,
    );
  }

  await upsertComment(`${TITLE}Evals in progress... ⌛`);

  const reportFilters: ReportFilters = {
    scores: args.data.report_scores,
    metrics: args.data.report_metrics,
  };

  const tables: string[] = [];
  let update: Promise<void> | undefined;
  async function postLiveResults() {
    let count: number;
    do {
      count = tables.length;
      try {
        await upsertComment(TITLE + tables.join("\n\n"));
      } catch (error) {
        core.warning(`Live comment update failed: ${error}`);
      }
    } while (tables.length > count);
    update = undefined;
  }
  try {
    await runEval(args.data, summary => {
      tables.push(formatSummary(summary, reportFilters));
      update ??= postLiveResults();
    });
  } catch (error) {
    await update;
    const logs = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
    await upsertComment(
      TITLE +
        [
          `Evals failed. See the [workflow logs](${logs}) for details.`,
          ...tables,
        ].join("\n\n"),
    );
    throw error;
  }
  await update;
  const finalReport =
    TITLE + (tables.join("\n\n") || "No experiments to report");
  try {
    await upsertComment(finalReport);
  } catch (error) {
    core.warning(`Final comment update failed, retrying: ${error}`);
    await upsertComment(finalReport);
  }
}

interface ReportFilters {
  scores: string[];
  metrics: string[];
}

interface ReportRow {
  name: string;
  avg: string;
  improvements?: number;
  regressions?: number;
}

export function formatSummary(
  summary: ExperimentSummary,
  reportFilters: Partial<ReportFilters> = {},
) {
  const label = `${summary.projectName} (${summary.experimentName})`;
  const text = summary.experimentUrl
    ? `**[${label}](${summary.experimentUrl})**`
    : `**${label}**`;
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
        avg: `${round(scoreSummary.score * 100, 1)}%${diffText}`,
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
        avg: `${round(metricSummary.metric, 2)}${metricSummary.unit}${diffText}`,
        improvements: metricSummary.improvements,
        regressions: metricSummary.regressions,
      };
    });

  const table = formatResultsTable(scoreRows, metricRows);
  return table ? `${text}\n\n${table}` : text;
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
    ({ name, avg, improvements, regressions }) =>
      `${capitalize(name)} | ${avg} | ${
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
