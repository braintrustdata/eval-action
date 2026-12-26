import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vite-plus/test";
import { runEval } from "./braintrust";
import { formatArtifact } from "./artifact-report";

vi.mock("./braintrust", () => ({ runEval: vi.fn() }));
vi.mock("@actions/core", async importOriginal => ({
  ...(await importOriginal<typeof import("@actions/core")>()),
  debug: vi.fn(),
  info: vi.fn(),
  setFailed: vi.fn(),
  warning: vi.fn(),
}));

it("writes job summaries and publishes opt-in PR artifacts through the REST API", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const evaluated = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  const head = "b".repeat(40);
  const temp = await mkdtemp(path.join(tmpdir(), "eval-report-test-"));
  const event = path.join(temp, "event.json");
  const summary = path.join(temp, "summary.md");
  const output = path.join(temp, "output");
  const requests: {
    method?: string;
    path: string;
    version?: string | string[];
    body: unknown;
  }[] = [];
  const commentUpdates: string[] = [];
  let comment:
    | { id: number; html_url: string; user: { login: string }; body: string }
    | undefined;
  let status = 201;
  const server = createServer(async (request, response) => {
    if (request.method === "HEAD") {
      response.writeHead(200).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/graphql") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: { viewer: { login: "eval-bot" } } }));
      return;
    }
    if (url.pathname.includes("/issues/")) {
      response.writeHead(200, { "Content-Type": "application/json" });
      if (request.method === "GET") {
        response.end(JSON.stringify(comment ? [comment] : []));
        return;
      }
      comment = {
        id: 12,
        html_url: "https://github.example.com/org/repo/pull/7#issuecomment-12",
        user: { login: "eval-bot" },
        body: JSON.parse(body).body,
      };
      commentUpdates.push(comment.body);
      response.end(JSON.stringify(comment));
      return;
    }
    requests.push({
      method: request.method,
      path: decodeURIComponent(request.url ?? ""),
      version: request.headers["x-github-api-version"],
      body: body ? JSON.parse(body) : undefined,
    });
    response
      .writeHead(status, { "Content-Type": "application/json" })
      .end(
        JSON.stringify(
          status === 201 ? { number: 1 } : { message: "Forbidden" },
        ),
      );
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await writeFile(
      event,
      JSON.stringify({
        number: 7,
        pull_request: { number: 7, head: { sha: head } },
      }),
      { mode: 0o600 },
    );
    const inputs = {
      GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      GITHUB_SERVER_URL: "https://github.example.com",
      GITHUB_REPOSITORY: "org/repo",
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: event,
      GITHUB_SHA: evaluated,
      GITHUB_RUN_ID: "42",
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: output,
      INPUT_ROOT: root,
      INPUT_RUNTIME: "node",
      INPUT_USE_PROXY: "false",
      INPUT_COMMENT: "false",
      INPUT_GITHUB_TOKEN: "test-token",
      INPUT_STEP_KEY: "workflow@refs/pull/7/merge - runtime/node",
      INPUT_REPORT_METRICS: "Duration",
      INPUT_PR_ARTIFACT: "",
    };
    for (const [key, value] of Object.entries(inputs)) vi.stubEnv(key, value);
    const { run } = await import("./main");
    const { setFailed, warning } = await import("@actions/core");

    const reportEval = async (fail = false) => {
      await writeFile(summary, "", { mode: 0o600 });
      await writeFile(output, "", { mode: 0o600 });
      vi.mocked(runEval).mockImplementation(async (_params, onSummary) => {
        onSummary({
          projectName: "project",
          experimentName: "experiment",
          experimentUrl: "https://example.com/experiment",
          scores: {
            Accuracy: {
              name: "Accuracy",
              score: 1,
              diff: 0.15,
              improvements: 3,
            },
            "<script>example</script>": {
              name: "markup",
              score: 0.7,
              regressions: 1,
            },
          },
          metrics: {
            Latency: { name: "Latency", metric: 1, unit: "s" },
            Duration: { name: "Duration", metric: 2, unit: "s" },
          },
        });
        onSummary({
          projectName: "Tool selection",
          experimentName: "experiment",
          experimentUrl: "https://example.com/tool-selection",
          comparison: { status: "skipped", reason: "Baseline <pending>" },
          scores: {},
        });
        if (fail) throw new Error("bt eval failed");
      });
      await run();
      const report = (await readFile(summary, "utf8")).trimEnd();
      expect(report).toContain("https://example.com/experiment");
      expect(report).toContain("Accuracy");
      expect(report).toContain(
        "Comparison skipped. Baseline &#60;pending&#62;",
      );
      expect(report).not.toContain("Latency");
      return report;
    };

    const report = await reportEval();
    expect(requests).toHaveLength(0);

    vi.stubEnv("INPUT_PR_ARTIFACT", "true");
    expect(await reportEval()).toBe(report);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual({
      method: "PUT",
      version: "2026-03-10",
      path: expect.stringMatching(
        /^\/repos\/org\/repo\/pulls\/7\/artifacts\/Braintrust evals - [a-f0-9]{12}$/,
      ),
      body: {
        type: "embedded_html",
        body: expect.stringContaining(evaluated),
        commit_oid: head,
      },
    });
    const html = (requests[0].body as { body: string }).body;
    expect(html).toContain(
      'aria-label="Current score 100.0%, baseline score 85.0%"',
    );
    expect(html).toContain('<span class="change-number good">+15 pp</span>');
    expect(html).toContain("&lt;script&gt;example&lt;/script&gt;");
    expect(html).not.toContain("<script>example</script>");
    expect(html.match(/<span>Copy table<\/span>/g)).toHaveLength(1);
    const copyText = html.match(
      /<textarea rows="5" readonly>([\s\S]*?)<\/textarea>/,
    )?.[1];
    expect(copyText?.split("\n")).toEqual([
      "Name\tAverage\tImproved\tRegressed",
      "Scores\t\t\t",
      "Accuracy\t100% (+15pp)\t3\t—",
      "&lt;script&gt;example&lt;/script&gt;\t70%\t—\t1",
      "Metrics\t\t\t",
      "Duration\t2s\t—\t—",
    ]);
    expect(html).not.toContain("Latency");
    expect(html).toContain("Comparison skipped. Baseline &lt;pending&gt;");
    expect(html).not.toContain("<pending>");
    expect(html).toContain('href="https://example.com/experiment"');

    status = 403;
    expect(await reportEval()).toBe(report);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("could not be published"),
    );
    expect(setFailed).not.toHaveBeenCalled();

    status = 201;
    const partial = await reportEval(true);
    expect(partial).toContain(
      "https://github.example.com/org/repo/actions/runs/42",
    );
    expect(requests).toHaveLength(3);
    expect(requests[2]).toMatchObject({
      path: requests[0].path,
      body: {
        body: expect.stringContaining(
          "https://github.example.com/org/repo/actions/runs/42",
        ),
        commit_oid: head,
      },
    });
    expect(setFailed).toHaveBeenCalledWith("Error: bt eval failed");

    vi.stubEnv("INPUT_COMMENT", "true");
    const artifactLink =
      "[View full eval report](https://github.example.com/org/repo/pull/7/artifacts/1)";
    expect(await reportEval()).toBe(report);
    expect(requests.at(-1)?.path).toBe(requests[0].path);
    expect(
      commentUpdates.some(body => body.includes("Evals in progress")),
    ).toBe(true);
    expect(commentUpdates.at(-1)).toContain(artifactLink);
    expect(commentUpdates.at(-1)).toMatch(/^## Braintrust evals\n/);
    expect(commentUpdates.at(-1)).toContain(
      "- [project](<https://example.com/experiment>)",
    );
    expect(commentUpdates.at(-1)).toContain(
      "- [Tool selection](<https://example.com/tool-selection>)",
    );
    expect(commentUpdates.at(-1)).not.toContain("Accuracy");

    expect(await reportEval(true)).toBe(partial);
    expect(commentUpdates.at(-1)).toContain("Evals failed");
    expect(commentUpdates.at(-1)).toContain(artifactLink);
    expect(commentUpdates.at(-1)).not.toContain("Accuracy");

    status = 403;
    expect(await reportEval()).toBe(report);
    expect(commentUpdates.at(-1)).toContain("Accuracy");
    expect(commentUpdates.at(-1)).not.toContain(artifactLink);
  } finally {
    vi.unstubAllEnvs();
    server.close();
    await rm(temp, { recursive: true, force: true });
  }
});

it("ranks score changes per experiment and uses the same scale across charts", () => {
  const report = formatArtifact([
    {
      projectName: "project",
      experimentName: "first",
      scoreRows: [
        {
          name: "Smaller improvement",
          avg: "72%",
          delta: "(+2pp)",
          scoreChange: 2,
        },
        {
          name: "Largest regression",
          avg: "62%",
          delta: "(-8pp)",
          scoreChange: -8,
        },
        { name: "Unchanged", avg: "90%", delta: "(+0pp)", scoreChange: 0 },
      ],
      metricRows: [],
    },
    {
      projectName: "project",
      experimentName: "second",
      scoreRows: [
        { name: "Other score", avg: "74%", delta: "(+4pp)", scoreChange: 4 },
      ],
      metricRows: [],
    },
    {
      projectName: "project",
      experimentName: "without baseline",
      scoreRows: [{ name: "New score", avg: "80%", delta: "" }],
      metricRows: [],
    },
  ]);
  const charts = [
    ...report.matchAll(/<section class="score-changes"[\s\S]*?<\/section>/g),
  ].map(([chart]) => chart);
  expect(charts).toHaveLength(2);
  expect(charts[0].indexOf("Largest regression")).toBeLessThan(
    charts[0].indexOf("Smaller improvement"),
  );
  expect(charts[0]).toContain('class="change-bar bad" style="width:50.000%"');
  expect(charts[0]).toContain('class="change-bar zero"');
  expect(charts[1]).toContain('class="change-bar good" style="width:25.000%"');
  for (const chart of charts) {
    expect(chart).toContain(
      "<span>−8 pp</span><span>0</span><span>+8 pp</span>",
    );
  }
  expect(report).toContain('<th scope="row">New score</th>');
});

it("escapes formula-like clipboard cells without changing the visible labels", () => {
  const labels = ["=1+1", " \t+2", "\n-3", "@score", "＝4", '"=5"'];
  const report = formatArtifact([
    {
      projectName: "project",
      experimentName: "experiment",
      scoreRows: labels.map(name => ({ name, avg: "80%", delta: "" })),
      metricRows: [],
    },
  ]);
  const copyText = report.match(
    /<textarea rows="5" readonly>([\s\S]*?)<\/textarea>/,
  )?.[1];
  expect(
    copyText
      ?.split("\n")
      .slice(2)
      .map(row => row.split("\t")),
  ).toEqual(
    ["=1+1", "  +2", " -3", "@score", "＝4", "&quot;=5&quot;"].map(label => [
      `&#39;${label}`,
      "80%",
      "—",
      "—",
    ]),
  );
  expect(report).toContain('<th scope="row">=1+1</th>');
});
