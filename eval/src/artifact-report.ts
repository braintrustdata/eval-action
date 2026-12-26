import type { ExperimentSummary } from "./braintrust";

export interface ReportRow {
  name: string;
  avg: string;
  delta: string;
  improvements?: number;
  regressions?: number;
  scorePercent?: number;
  scoreChange?: number;
  baselinePercent?: number;
}

interface ExperimentReport {
  projectName: string;
  experimentName: string;
  experimentUrl?: string | null;
  comparison?: ExperimentSummary["comparison"];
  scoreRows: ReportRow[];
  metricRows: ReportRow[];
}

// Palette values follow the Braintrust app's primary, accent, comparison, good,
// and bad tokens. Keep the report self-contained for GitHub's preview.
const styles = `
:root {
  color-scheme: light dark;
  --surface: #fff;
  --muted: #fafafa;
  --border: #e4e4e7;
  --text: #18181b;
  --secondary: #52525c;
  --accent: #3a4af8;
  --baseline: #7436d9;
  --good: #007a55;
  --good-bg: #ecfdf5;
  --bad: #b91c3e;
  --bad-bg: #fef2f5;
  font: 14px/1.45 Inter, system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --surface: #09090b;
    --muted: #18181b;
    --border: #3f3f46;
    --text: #fafafa;
    --secondary: #d4d4d8;
    --accent: #9eb6ff;
    --baseline: #cdb5fd;
    --good: #5ee9b5;
    --good-bg: #002c22;
    --bad: #fca5b8;
    --bad-bg: #450a17;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--surface); color: var(--text); }
main { max-width: 68rem; margin: auto; padding: clamp(1rem, 4vw, 2.5rem); }
h1, h2, p { margin: 0; }
h1 { font-size: clamp(1.65rem, 4vw, 2.25rem); letter-spacing: -.04em; line-height: 1.1; }
h2 { font-size: 1rem; font-weight: 650; overflow-wrap: anywhere; }
a { color: var(--accent); text-underline-offset: .2em; }
a:focus-visible, .scroll:focus-visible, summary:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.brand, .project, .legend, footer { color: var(--secondary); }
.brand { margin-bottom: .4rem; font-weight: 650; }
.project { margin: 0 0 .2rem; overflow-wrap: anywhere; font-size: .85rem; }
.totals, article, .notice { border: 1px solid var(--border); border-radius: 12px; }
.totals { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 1.4rem 0; background: var(--muted); }
.totals div { padding: clamp(.55rem, 2vw, 1rem); }
.totals div + div { border-left: 1px solid var(--border); }
dt { color: var(--secondary); overflow-wrap: anywhere; font-size: .85rem; }
dd { margin: .25rem 0 0; font-size: 1.5rem; font-weight: 650; line-height: 1; }
dd, .value, .count { font-variant-numeric: tabular-nums; }
.good { color: var(--good); }
.bad { color: var(--bad); }
.notice { margin: 1rem 0; padding: .8rem 1rem; background: var(--bad-bg); }
.notice a { color: inherit; }
article { margin-top: 1rem; }
article header { display: flex; gap: .65rem 1.1rem; flex-wrap: wrap; align-items: center; justify-content: space-between; padding: .9rem 1rem; }
article a { white-space: nowrap; font-size: .85rem; }
.legend { display: flex; gap: 1rem; flex-wrap: wrap; margin: 1.25rem 0 .5rem; font-size: .85rem; }
.legend span::before { display: inline-block; margin-right: .4rem; content: ""; }
.legend .current::before { width: .8rem; height: .45rem; border-radius: 2px; background: var(--accent); }
.legend .baseline::before { width: .16rem; height: .7rem; vertical-align: -.13rem; background: var(--baseline); }
.scroll { overflow-x: auto; }
table { width: 100%; min-width: 32rem; border-collapse: collapse; text-align: left; }
.table-toolbar { position: relative; padding: .65rem 1rem; border-top: 1px solid var(--border); background: var(--muted); color: var(--secondary); font-size: .85rem; font-weight: 650; }
.copy-table summary { position: absolute; top: .35rem; right: .75rem; padding: .2rem .55rem; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); list-style: none; cursor: pointer; font-weight: 550; }
.copy-table summary::-webkit-details-marker { display: none; }
.copy-table summary:hover { border-color: var(--secondary); }
.copy-table textarea { display: block; width: 100%; margin-top: .35rem; padding: .4rem; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); font: .8rem ui-monospace, monospace; }
.copy-table label { display: block; margin-top: .75rem; font-weight: 400; }
.copy-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
th, td { padding: .6rem 1rem; border-top: 1px solid var(--border); }
thead th { color: var(--secondary); font-size: .8rem; font-weight: 550; }
tbody th { width: 34%; overflow-wrap: anywhere; font-weight: 550; }
.group-heading { background: var(--muted); color: var(--secondary); font-size: .8rem; font-weight: 650; }
td:nth-child(n+3), thead th:nth-child(n+3) { text-align: right; }
.value { font-weight: 650; }
.delta { margin-left: .35rem; color: var(--secondary); font-size: .85rem; }
.count { display: inline-block; min-width: 1.7rem; padding: .1rem .45rem; border-radius: 5px; text-align: center; font-weight: 550; }
.count.good { background: var(--good-bg); }
.count.bad { background: var(--bad-bg); }
.track { position: relative; width: 100%; min-width: 5rem; max-width: 12rem; height: .42rem; margin-top: .4rem; border-radius: 3px; background: var(--border); }
.fill { display: block; height: 100%; border-radius: 3px; background: var(--accent); }
.marker { position: absolute; top: -.18rem; width: 2px; height: .78rem; transform: translateX(-50%); background: var(--baseline); }
.score-changes { padding: .75rem 1rem 1rem; border-top: 1px solid var(--border); }
.score-changes h3 { margin: 0 0 .65rem; font-size: .85rem; }
.change-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) 5rem; gap: .35rem .8rem; align-items: center; }
.change-name { font-size: .85rem; overflow-wrap: anywhere; }
.change-track { position: relative; height: 1.1rem; background: var(--muted); border-radius: 4px; }
.change-track::after { position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: var(--border); content: ""; }
.change-bar { display: block; position: absolute; top: .2rem; bottom: .2rem; border-radius: 2px; }
.change-bar.good { left: 50%; background: var(--good); }
.change-bar.bad { right: 50%; background: var(--bad); }
.change-bar.zero { left: 50%; width: 4px; transform: translateX(-50%); background: var(--secondary); z-index: 1; }
.change-number { font-size: .85rem; text-align: right; font-variant-numeric: tabular-nums; }
.change-axis { grid-column: 2; display: flex; justify-content: space-between; color: var(--secondary); font-size: .72rem; font-variant-numeric: tabular-nums; }
.empty { margin: .65rem 1rem 1rem; color: var(--secondary); }
footer { margin-top: 1.4rem; font-size: .8rem; overflow-wrap: anywhere; }
@media (max-width: 36rem) {
  table { min-width: 0; table-layout: fixed; }
  th, td { padding: .55rem .4rem; overflow-wrap: anywhere; }
  th:first-child { width: 32%; padding-left: .65rem; }
  th:nth-child(2) { width: 30%; }
  th:last-child, td:last-child { padding-right: .65rem; }
  thead th { font-size: .75rem; }
  .track { min-width: 0; }
  .delta { display: block; margin: .1rem 0 0; }
  .change-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr) 3.6rem; gap: .35rem .4rem; }
  .change-axis { font-size: .67rem; }
}
`;

const copyScript = `
for (const details of document.querySelectorAll(".copy-table")) {
  const button = details.querySelector("summary");
  const label = button.querySelector("span");
  const text = details.querySelector("textarea");
  const status = details.querySelector("[role=status]");
  let reset;

  button.addEventListener("click", async event => {
    if (details.open) return;
    event.preventDefault();
    details.open = true;
    text.focus();
    text.select();
    // The synchronous copy command can work during the click in a sandboxed
    // iframe even when the async clipboard API is unavailable.
    let copied = false;
    try {
      copied = document.execCommand("copy");
      if (!copied && navigator.clipboard) {
        await navigator.clipboard.writeText(text.value);
        copied = true;
      }
    } catch {
      // Keep the selected text visible for manual copying.
    }
    if (!copied) return;

    details.open = false;
    button.focus();
    label.textContent = "Copied";
    status.textContent = "Table copied";
    clearTimeout(reset);
    reset = setTimeout(() => {
      label.textContent = "Copy table";
      status.textContent = "";
    }, 2000);
  });
}
`;

const columns = ["Name", "Average", "Improved", "Regressed"];

export function formatArtifact(
  experiments: ExperimentReport[],
  evaluatedCommit?: string,
  failureLogs?: string,
) {
  const rows = experiments.flatMap(exp => [
    ...exp.scoreRows,
    ...exp.metricRows,
  ]);
  const changes = rows.reduce(
    (counts, row) => ({
      improved: counts.improved + (row.improvements ?? 0),
      regressed: counts.regressed + (row.regressions ?? 0),
    }),
    { improved: 0, regressed: 0 },
  );
  const logs = safeLink(failureLogs);
  const hasCharts = rows.some(row => inScoreRange(row.scorePercent));
  const hasBaseline = rows.some(
    row => inScoreRange(row.scorePercent) && inScoreRange(row.baselinePercent),
  );
  const changeScale = experiments.reduce(
    (max, experiment) =>
      experiment.scoreRows.reduce(
        (scale, row) =>
          Math.max(scale, Math.ceil(Math.abs(row.scoreChange ?? 0))),
        max,
      ),
    1,
  );

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Braintrust eval report</title>
<style>${styles}</style>
</head>
<body>
<main>
<header>
<p class="brand">Braintrust</p>
<h1>Eval report</h1>
</header>
${failureLogs ? `<p class="notice bad"><strong>Evals failed.</strong>${logs ? ` <a href="${logs}">View workflow logs</a>` : ""}</p>` : ""}
${
  experiments.length
    ? `<dl class="totals">
<div><dt>Experiments</dt><dd>${experiments.length}</dd></div>
<div><dt>Reported improvements</dt><dd class="good">${changes.improved}</dd></div>
<div><dt>Reported regressions</dt><dd class="bad">${changes.regressed}</dd></div>
</dl>`
    : "<p>No experiments to report.</p>"
}
${hasCharts ? `<p class="legend"><span class="current">Current score</span>${hasBaseline ? '<span class="baseline">Baseline score</span>' : ""}</p>` : ""}
${experiments.map(experiment => renderExperiment(experiment, changeScale)).join("\n")}
${evaluatedCommit ? `<footer>Evaluated commit <code>${escapeHtml(evaluatedCommit)}</code></footer>` : ""}
</main>
${rows.length ? `<script>${copyScript}</script>` : ""}
</body>
</html>`;
}

function renderExperiment(experiment: ExperimentReport, changeScale: number) {
  const url = safeLink(experiment.experimentUrl);
  const skipped = experiment.comparison?.status === "skipped";
  const reason = experiment.comparison?.reason?.trim();
  return `<article>
<header>
<div><p class="project">${escapeHtml(experiment.projectName)}</p><h2>${escapeHtml(experiment.experimentName)}</h2></div>
${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">View in Braintrust ↗</a>` : ""}
</header>
${skipped ? `<p>Comparison skipped.${reason ? " " + escapeHtml(reason) : ""}</p>` : ""}
${renderScoreChanges(experiment.scoreRows, changeScale)}
${renderTable(experiment)}
</article>`;
}

function renderScoreChanges(rows: ReportRow[], scale: number) {
  const changes = rows
    .flatMap(row =>
      row.scoreChange === undefined
        ? []
        : [{ name: row.name, change: row.scoreChange }],
    )
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  if (!changes.length) return "";

  return `<section class="score-changes" aria-label="Score changes from baseline">
<h3>Score changes from baseline</h3>
<div class="change-grid">
${changes
  .map(({ name, change }) => {
    const tone = change < 0 ? "bad" : change > 0 ? "good" : "zero";
    const width = (Math.abs(change) / scale) * 50;
    return `<span class="change-name">${escapeHtml(name)}</span>
<span class="change-track" aria-hidden="true"><span class="change-bar ${tone}"${change ? ` style="width:${width.toFixed(3)}%"` : ""}></span></span>
<span class="change-number ${tone}">${change < 0 ? "−" : change > 0 ? "+" : ""}${Math.abs(change)} pp</span>`;
  })
  .join("\n")}
<div class="change-axis" aria-hidden="true"><span>−${scale} pp</span><span>0</span><span>+${scale} pp</span></div>
</div>
</section>`;
}

function renderTable({ scoreRows, metricRows }: ExperimentReport) {
  const sections = [
    { title: "Scores", rows: scoreRows },
    { title: "Metrics", rows: metricRows },
  ].filter(section => section.rows.length);
  if (!sections.length)
    return '<p class="empty">No scores or metrics to display.</p>';

  const copyText = [
    columns,
    ...sections.flatMap(({ title, rows }) => [
      [title, "", "", ""],
      ...rows.map(row => [
        row.name,
        [row.avg, row.delta].filter(Boolean).join(" "),
        row.improvements?.toString() ?? "—",
        row.regressions?.toString() ?? "—",
      ]),
    ]),
  ]
    .map(cells => cells.map(formatClipboardCell).join("\t"))
    .join("\n");
  return `<div class="table-toolbar"><span>Results</span>
<details class="copy-table">
<summary><span>Copy table</span></summary>
<span class="copy-status" role="status"></span>
<label>Copy this text<textarea rows="5" readonly>${escapeHtml(copyText)}</textarea></label>
</details></div>
<div class="scroll" role="region" aria-label="Results" tabindex="0"><table aria-label="Results">
<thead><tr>${columns.map(column => `<th scope="col">${column}</th>`).join("")}</tr></thead>
${sections
  .map(
    ({ title, rows }) => `<tbody>
<tr><th class="group-heading" scope="rowgroup" colspan="${columns.length}">${title}</th></tr>
${rows
  .map(
    row => `<tr>
<th scope="row">${escapeHtml(row.name)}</th>
<td><span class="value">${escapeHtml(row.avg)}</span>${row.delta ? `<span class="delta">${escapeHtml(row.delta)}</span>` : ""}${scoreChart(row)}</td>
<td>${count(row.improvements, "good")}</td>
<td>${count(row.regressions, "bad")}</td>
</tr>`,
  )
  .join("\n")}</tbody>`,
  )
  .join("\n")}
</table></div>`;
}

function formatClipboardCell(value: string) {
  const cell = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");
  // Preserve the TSV cell boundary and force formula-like cells to paste as text.
  const leading = cell.trimStart().normalize("NFKC");
  return /^[=+@"-]/.test(leading) ? `'${cell}` : cell;
}

function count(value: number | undefined, tone: "good" | "bad") {
  if (!value) return value === 0 ? "0" : "—";
  return `<span class="count ${tone}">${value}</span>`;
}

function inScoreRange(value: number | undefined): value is number {
  return value !== undefined && value >= 0 && value <= 100;
}

function scoreChart({ scorePercent, baselinePercent }: ReportRow) {
  if (!inScoreRange(scorePercent)) return "";
  const baseline = inScoreRange(baselinePercent)
    ? baselinePercent.toFixed(1)
    : undefined;
  const label = baseline
    ? `Current score ${scorePercent.toFixed(1)}%, baseline score ${baseline}%`
    : `Current score ${scorePercent.toFixed(1)}%`;
  return `<div class="track" role="img" aria-label="${label}" title="${label}"><span class="fill" style="width:${scorePercent.toFixed(1)}%"></span>${baseline ? `<span class="marker" style="left:${baseline}%"></span>` : ""}</div>`;
}

function safeLink(value?: string | null) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:")
      return escapeHtml(url.href);
  } catch {
    return undefined;
  }
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
