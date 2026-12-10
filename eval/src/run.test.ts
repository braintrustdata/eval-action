import { afterEach, expect, it, vi } from "vite-plus/test";
import * as core from "@actions/core";
import { runEval } from "./braintrust";
import { upsertComment } from "./comment";
import { run } from "./main";

vi.mock("@actions/core", () => ({ getInput: vi.fn(), setFailed: vi.fn() }));
vi.mock("./braintrust", () => ({ runEval: vi.fn() }));
vi.mock("./comment", () => ({ upsertComment: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("passes the bt_path input through to runEval", async () => {
  const inputs: Record<string, string> = {
    runtime: "node",
    use_proxy: "false",
    bt_path: "C:\\Runner Tools\\bt.exe",
  };
  vi.mocked(core.getInput).mockImplementation(key => inputs[key] ?? "");

  await run();

  expect(runEval).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ bt_path: inputs.bt_path }),
    expect.any(Function),
  );
  expect(core.setFailed).not.toHaveBeenCalled();
});

it("retains completed summaries when bt exits during a live comment update", async () => {
  vi.stubEnv("GITHUB_SERVER_URL", "https://github.example.com");
  vi.stubEnv("GITHUB_REPOSITORY", "org/repo");
  vi.stubEnv("GITHUB_RUN_ID", "42");
  const inputs: Record<string, string> = {
    runtime: "node",
    use_proxy: "false",
  };
  vi.mocked(core.getInput).mockImplementation(key => inputs[key] ?? "");
  let finishUpdate!: () => void;
  const liveComment = new Promise<void>(resolve => {
    finishUpdate = resolve;
  });
  vi.mocked(upsertComment)
    .mockResolvedValueOnce()
    .mockReturnValueOnce(liveComment)
    .mockResolvedValue(undefined);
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
  await vi.waitFor(() => expect(upsertComment).toHaveBeenCalledTimes(3));
  expect(vi.mocked(upsertComment).mock.lastCall?.[0]).toContain(
    "project (second)",
  );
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
