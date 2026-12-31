import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import * as core from "@actions/core";
import { type ExperimentSummary, runEval } from "./braintrust";
import { upsertComment } from "./pull-request";
import { run } from "./main";

vi.mock("@actions/core", () => ({
  getInput: vi.fn(),
  info: vi.fn(),
  setFailed: vi.fn(),
  setOutput: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("./braintrust", () => ({ runEval: vi.fn() }));
vi.mock("./pull-request", () => ({ upsertComment: vi.fn() }));

const regressed: ExperimentSummary = {
  projectName: "project",
  experimentName: "regressed",
  experimentUrl: "https://example.com/regressed",
  scores: { Accuracy: { name: "Accuracy", score: 0.5, regressions: 2 } },
  metrics: {
    Duration: { name: "Duration", metric: 1, unit: "s", regressions: 3 },
  },
};

function mockInputs(inputs: Record<string, string>) {
  vi.mocked(core.getInput).mockImplementation(
    key => ({ runtime: "node", use_proxy: "false", ...inputs })[key] ?? "",
  );
}

function outputs() {
  return Object.fromEntries(vi.mocked(core.setOutput).mock.calls);
}

beforeEach(() => {
  vi.mocked(upsertComment).mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each([
  [
    { bt_path: "C:\\Runner Tools\\bt.exe" },
    { bt_path: "C:\\Runner Tools\\bt.exe" },
  ],
  [{ bt_version: "0.37.1" }, { bt_version: "0.37.1" }],
  [{ bt_version: "v0.37.1" }, { bt_version: "0.37.1" }],
  [{ bt_version: "1.0.0-rc.1" }, { bt_version: "1.0.0-rc.1" }],
  [{ bt_version: "latest" }, { bt_version: "latest" }],
])("passes %j through to runEval", async (inputs, expected) => {
  mockInputs(inputs);

  await run();

  expect(runEval).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining(expected),
    expect.any(Function),
  );
  expect(core.setFailed).not.toHaveBeenCalled();
});

const invalidVersion = "bt_version must be an exact CLI version";
it.each([
  [{ bt_version: "^0.36.0" }, invalidVersion],
  [{ bt_version: "0.36" }, invalidVersion],
  [{ bt_version: "next" }, invalidVersion],
  [{ bt_version: "github:braintrustdata/bt" }, invalidVersion],
  [{ bt_version: "file:../bt" }, invalidVersion],
  [
    { bt_path: "/usr/local/bin/bt", bt_version: "0.37.1" },
    "Set either bt_path or bt_version, not both",
  ],
])("rejects %j", async (inputs, message) => {
  mockInputs(inputs);

  await run();

  expect(runEval).not.toHaveBeenCalled();
  expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining(message));
});

it("retains completed summaries when bt exits during a live comment update", async () => {
  vi.stubEnv("GITHUB_SERVER_URL", "https://github.example.com");
  vi.stubEnv("GITHUB_REPOSITORY", "org/repo");
  vi.stubEnv("GITHUB_RUN_ID", "42");
  mockInputs({});
  let finishUpdate!: () => void;
  const liveComment = new Promise<void>(resolve => {
    finishUpdate = resolve;
  });
  vi.mocked(upsertComment)
    .mockResolvedValueOnce([])
    .mockReturnValueOnce(liveComment.then(() => []))
    .mockResolvedValue([]);
  let finishEval!: () => void;
  const pendingEval = new Promise<void>(resolve => {
    finishEval = resolve;
  });
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary({ projectName: "project", experimentName: "first", scores: {} });
    onSummary({ projectName: "project", experimentName: "second", scores: {} });
    await pendingEval;
    throw new Error("bt eval failed (exit code 1)");
  });

  const finished = run();
  await vi.waitFor(() => expect(upsertComment).toHaveBeenCalledTimes(2));
  finishUpdate();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(upsertComment).toHaveBeenCalledTimes(2);
  finishEval();
  await finished;

  const comment = vi.mocked(upsertComment).mock.lastCall?.[0];
  expect(comment).toContain(
    "https://github.example.com/org/repo/actions/runs/42",
  );
  expect(comment).toContain("project (first)");
  expect(comment).toContain("project (second)");
  expect(core.setFailed).toHaveBeenCalledWith(
    "Error: bt eval failed (exit code 1)",
  );
});

it("bounds live comment updates while retaining every completed experiment", async () => {
  mockInputs({});
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  try {
    vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
      for (let index = 0; index < 100; index++) {
        clock.mockReturnValue(index * 100);
        onSummary({
          projectName: "project",
          experimentName: `eval-${index}`,
          scores: {},
        });
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      clock.mockReturnValue(30_001);
      onSummary({
        projectName: "project",
        experimentName: "after-cooldown",
        scores: {},
      });
      await new Promise<void>(resolve => setImmediate(resolve));
    });

    await run();

    expect(upsertComment).toHaveBeenCalledTimes(4);
    const final = vi.mocked(upsertComment).mock.lastCall?.[0];
    expect(final).toContain("project (eval-0)");
    expect(final).toContain("project (eval-99)");
    expect(final).toContain("project (after-cooldown)");
    expect(core.setFailed).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it("sets outputs for later steps", async () => {
  mockInputs({});
  vi.mocked(upsertComment).mockResolvedValue([
    "https://github.com/org/repo/pull/1#issuecomment-1",
  ]);
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary(regressed);
    onSummary({ projectName: "project", experimentName: "clean", scores: {} });
  });

  await run();

  expect(outputs()).toEqual({
    summaries: [
      regressed,
      { projectName: "project", experimentName: "clean", scores: {} },
    ],
    experiment_urls: ["https://example.com/regressed"],
    comment_url: "https://github.com/org/repo/pull/1#issuecomment-1",
    score_regressions: 2,
    metric_regressions: 3,
  });
  expect(core.setFailed).not.toHaveBeenCalled();
});

it("sets outputs for completed summaries when bt fails", async () => {
  mockInputs({});
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary(regressed);
    throw new Error("bt eval failed (exit code 1)");
  });

  await run();

  expect(outputs()).toMatchObject({
    experiment_urls: ["https://example.com/regressed"],
    comment_url: "",
    score_regressions: 2,
  });
  expect(core.setFailed).toHaveBeenCalledWith(
    "Error: bt eval failed (exit code 1)",
  );
});

it("fails on score regressions after reporting when fail_on_regression is set", async () => {
  mockInputs({ fail_on_regression: "true" });
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary(regressed);
  });

  await run();

  expect(vi.mocked(upsertComment).mock.lastCall?.[0]).toContain(
    "project (regressed)",
  );
  expect(outputs()).toMatchObject({ score_regressions: 2 });
  expect(core.setFailed).toHaveBeenCalledWith(
    expect.stringContaining("Found 2 score regression(s)"),
  );
});

it("ignores metric regressions when fail_on_regression is set", async () => {
  mockInputs({ fail_on_regression: "true" });
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary({ ...regressed, scores: {} });
  });

  await run();

  expect(outputs()).toMatchObject({ metric_regressions: 3 });
  expect(core.setFailed).not.toHaveBeenCalled();
});

it("passes regressions by default", async () => {
  mockInputs({});
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary(regressed);
  });

  await run();

  expect(core.setFailed).not.toHaveBeenCalled();
});

it("logs reports and sets outputs without commenting when comment is false", async () => {
  mockInputs({ comment: "false" });
  vi.mocked(runEval).mockImplementation(async (_args, onSummary) => {
    onSummary(regressed);
  });

  await run();

  expect(upsertComment).not.toHaveBeenCalled();
  expect(core.info).toHaveBeenCalledWith(
    expect.stringContaining("project (regressed)"),
  );
  expect(outputs()).toMatchObject({ comment_url: "", score_regressions: 2 });
  expect(core.setFailed).not.toHaveBeenCalled();
});

it("fails the step without commenting when comment is false", async () => {
  mockInputs({ comment: "false" });
  vi.mocked(runEval).mockRejectedValue(
    new Error("bt eval failed (exit code 1)"),
  );

  await run();

  expect(upsertComment).not.toHaveBeenCalled();
  expect(core.setFailed).toHaveBeenCalledWith(
    "Error: bt eval failed (exit code 1)",
  );
});

it("rejects boolean inputs other than true or false", async () => {
  mockInputs({ comment: "no" });

  await run();

  expect(runEval).not.toHaveBeenCalled();
  expect(upsertComment).not.toHaveBeenCalled();
  expect(core.setFailed).toHaveBeenCalledWith(
    expect.stringContaining("Invalid arguments"),
  );
});
